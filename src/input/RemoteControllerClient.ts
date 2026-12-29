import type { DataConnection, Peer as PeerType } from 'peerjs';
import type { ExtraActions, InputState } from '../core/types';

export interface RemoteStatus {
  connected: boolean;
  count: number;
  rttMs: number | null;
  transport: 'ws' | 'webrtc' | 'none';
}

export interface RemoteControllerCallbacks {
  onInput: (input: Partial<InputState> | null, extra?: Partial<ExtraActions>) => void;
  onStatusChange: (status: RemoteStatus) => void;
}

function makeSessionCode(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return `alpine-${code}`;
}

/**
 * Desktop-side remote controller host supporting two transports automatically:
 * - Local dev (npm run dev): low-latency Vite WebSocket relay (/ws)
 * - Static web hosting (GitHub Pages): peer-to-peer WebRTC DataChannel via PeerJS
 */
export class RemoteControllerClient {
  private readonly callbacks: RemoteControllerCallbacks;
  private ws: WebSocket | null = null;
  private peer: PeerType | null = null;
  private readonly dataConns = new Set<DataConnection>();

  private reconnectDelay = 1500;
  private reconnectTimer: number | null = null;
  private staleTimer: number | null = null;
  private disposed = false;
  private lastPacketAt = 0;
  private mode: 'none' | 'ws' | 'webrtc' = 'none';
  private status: RemoteStatus = { connected: false, count: 0, rttMs: null, transport: 'none' };

  constructor(callbacks: RemoteControllerCallbacks) {
    this.callbacks = callbacks;

    // Failsafe clears stale remote steering if phone stops transmitting > 1s
    this.staleTimer = window.setInterval(() => {
      if (this.lastPacketAt > 0 && performance.now() - this.lastPacketAt > 1000) {
        this.lastPacketAt = 0;
        this.callbacks.onInput(null);
      }
    }, 300);
  }

  /** Connects to the local Vite WebSocket relay (/ws). */
  startWebSocket(): void {
    if (this.disposed || this.mode !== 'none') return;
    this.mode = 'ws';
    this.status = { ...this.status, transport: 'ws' };
    this.connectWs();
  }

  /** Starts a peer-to-peer WebRTC room via PeerJS for static hosts like GitHub Pages. */
  async startWebRtc(): Promise<string> {
    if (this.disposed) {
      throw new Error('Client arrêté.');
    }
    this.mode = 'webrtc';
    this.status = { ...this.status, transport: 'webrtc' };

    const { Peer } = await import('peerjs');
    const peerId = makeSessionCode();

    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const peer = new Peer(peerId, { debug: 0 });
      this.peer = peer;

      const timeout = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error('Délai de signalisation WebRTC dépassé.'));
        }
      }, 10000);

      peer.on('open', (id) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          resolve(id);
        }
      });

      peer.on('connection', (conn) => {
        this.dataConns.add(conn);

        conn.on('open', () => {
          this.updateWebRtcStatus();
        });

        conn.on('data', (raw) => {
          let msg: Record<string, unknown>;
          if (typeof raw === 'string') {
            try {
              msg = JSON.parse(raw) as Record<string, unknown>;
            } catch {
              return;
            }
          } else if (raw && typeof raw === 'object') {
            msg = raw as Record<string, unknown>;
          } else {
            return;
          }

          if (msg.type === 'ping') {
            try {
              conn.send(JSON.stringify({ type: 'pong', t: msg.t }));
            } catch {
              // Ignore closed data channel
            }
            return;
          }

          this.handleMessage(msg);
        });

        const removeConn = () => {
          this.dataConns.delete(conn);
          if (this.dataConns.size === 0) {
            this.lastPacketAt = 0;
            this.callbacks.onInput(null);
          }
          this.updateWebRtcStatus();
        };

        conn.on('close', removeConn);
        conn.on('error', removeConn);
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timeout);
          reject(err);
        }
      });
    });
  }

  sendGyroSensitivity(value: number): void {
    const payload = JSON.stringify({ type: 'config', gyroSensitivity: value });
    if (this.mode === 'ws' && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(payload);
    } else if (this.mode === 'webrtc') {
      for (const conn of this.dataConns) {
        if (conn.open) {
          try {
            conn.send(payload);
          } catch {
            // Ignore transient send errors
          }
        }
      }
    }
  }

  private updateWebRtcStatus(): void {
    let openCount = 0;
    for (const conn of this.dataConns) {
      if (conn.open) openCount++;
    }
    this.status = {
      connected: openCount > 0,
      count: openCount,
      rttMs: openCount > 0 ? this.status.rttMs : null,
      transport: 'webrtc',
    };
    this.callbacks.onStatusChange(this.status);
  }

  private handleMessage(msg: Record<string, unknown>): void {
    if (msg.type === 'controller_status') {
      const connected = Boolean(msg.connected);
      const count = typeof msg.count === 'number' ? msg.count : connected ? 1 : 0;
      this.status = {
        connected,
        count,
        rttMs: connected ? this.status.rttMs : null,
        transport: this.mode,
      };
      if (!connected) {
        this.lastPacketAt = 0;
        this.callbacks.onInput(null);
      }
      this.callbacks.onStatusChange(this.status);
      return;
    }

    if (msg.type === 'rtt' && typeof msg.ms === 'number') {
      this.status = { ...this.status, rttMs: Math.max(0, Math.round(msg.ms)) };
      this.callbacks.onStatusChange(this.status);
      return;
    }

    if (msg.type === 'input') {
      this.lastPacketAt = performance.now();
      const input: Partial<InputState> = {
        steer: typeof msg.s === 'number' ? msg.s : 0,
        lean: typeof msg.l === 'number' ? msg.l : 0,
        brake: typeof msg.b === 'number' ? msg.b : 0,
        jump: Boolean(msg.j),
        toggleMode: Boolean(msg.m),
        reset: Boolean(msg.r),
      };
      const extra: Partial<ExtraActions> = {
        toggleCamera: Boolean(msg.c),
      };
      this.callbacks.onInput(input, extra);
    }
  }

  private connectWs(): void {
    if (this.disposed || this.mode !== 'ws') return;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const wsProtocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${wsProtocol}//${location.host}/ws`;

    try {
      this.ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws.addEventListener('open', () => {
      this.reconnectDelay = 1500;
      this.ws?.send(JSON.stringify({ type: 'hello', role: 'game' }));
    });

    this.ws.addEventListener('message', (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
      } catch {
        return;
      }
      this.handleMessage(msg);
    });

    this.ws.addEventListener('close', () => {
      this.ws = null;
      this.lastPacketAt = 0;
      this.callbacks.onInput(null);
      if (this.status.connected) {
        this.status = { connected: false, count: 0, rttMs: null, transport: 'ws' };
        this.callbacks.onStatusChange(this.status);
      }
      this.scheduleReconnect();
    });

    this.ws.addEventListener('error', () => {
      // Triggers close event automatically
    });
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.mode !== 'ws' || this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connectWs();
    }, this.reconnectDelay);
    this.reconnectDelay = Math.min(8000, this.reconnectDelay * 1.8);
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.staleTimer !== null) {
      window.clearInterval(this.staleTimer);
      this.staleTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    for (const conn of this.dataConns) {
      try {
        conn.close();
      } catch {
        // Ignore close errors
      }
    }
    this.dataConns.clear();
    if (this.peer) {
      this.peer.destroy();
      this.peer = null;
    }
  }
}
