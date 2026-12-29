import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Plugin } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { getLocalNetworkIp } from './network';

type ClientRole = 'game' | 'controller';

interface ClientMeta {
  role: ClientRole;
  ws: WebSocket;
}

export interface AlpineWsPluginOptions {
  useSsl?: boolean;
  /** Optional companion HTTP bridge port sharing the exact same WebSocket hub (for local webviews). */
  httpBridgePort?: number;
}

function safeSend(ws: WebSocket, payload: string): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(payload);
  } catch {
    // Ignore transient closed-socket send errors
  }
}

export function alpineWsPlugin(options: AlpineWsPluginOptions = {}): Plugin {
  const useSsl = options.useSsl ?? true;
  const httpBridgePort = options.httpBridgePort ?? 5174;

  return {
    name: 'alpine-descent-ws',
    configureServer(server) {
      const wss = new WebSocketServer({ noServer: true });
      const clients = new Map<WebSocket, ClientMeta>();
      let boundPort = 5173;
      let companionServer: http.Server | null = null;

      const getNetworkPayload = () => {
        const ip = getLocalNetworkIp();
        const protocol = useSsl ? 'https' : 'http';
        const wsProtocol = useSsl ? 'wss' : 'ws';
        const gameUrl = `${protocol}://${ip}:${boundPort}`;
        const controllerUrl = `${gameUrl}/controller`;
        const wsUrl = `${wsProtocol}://${ip}:${boundPort}/ws`;
        return {
          ip,
          port: boundPort,
          protocol,
          gameUrl,
          controllerUrl,
          wsUrl,
          httpBridgeUrl: useSsl ? `http://localhost:${httpBridgePort}` : undefined,
        };
      };

      const countControllers = (): number => {
        let count = 0;
        for (const meta of clients.values()) {
          if (meta.role === 'controller' && meta.ws.readyState === WebSocket.OPEN) {
            count++;
          }
        }
        return count;
      };

      const broadcastControllerStatus = () => {
        const count = countControllers();
        const msg = JSON.stringify({
          type: 'controller_status',
          connected: count > 0,
          count,
        });
        for (const meta of clients.values()) {
          safeSend(meta.ws, msg);
        }
      };

      const handleUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): boolean => {
        const pathname = new URL(req.url ?? '/', `${useSsl ? 'https' : 'http'}://localhost`).pathname;
        if (pathname !== '/ws') return false;
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
        return true;
      };

      // Serve dedicated lightweight controller HTML for /controller and /controller/
      server.middlewares.use((req, _res, next) => {
        if (req.url) {
          const [pathname, query] = req.url.split('?');
          if (pathname === '/controller' || pathname === '/controller/') {
            req.url = query ? `/controller.html?${query}` : '/controller.html';
          }
        }
        next();
      });

      server.middlewares.use('/api/network-info', (_req, res) => {
        const payload = getNetworkPayload();
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(payload));
      });

      const httpServer = server.httpServer;
      if (httpServer) {
        httpServer.once('listening', () => {
          const addr = httpServer.address() as AddressInfo | null;
          if (addr && typeof addr.port === 'number') {
            boundPort = addr.port;
          }
          const info = getNetworkPayload();
          console.log(`\n[Alpine Descent] Serveur ${useSsl ? 'HTTPS' : 'HTTP'} + WebSocket prêt`);
          console.log(`  Jeu (LAN)        : ${info.gameUrl}`);
          console.log(`  Manette iPhone   : ${info.controllerUrl}`);
          console.log(`  WebSocket relais : ${info.wsUrl}`);

          // Companion HTTP server sharing the exact same WebSocket hub (so http://localhost:5174
          // stays live and receives real-time inputs from https://<LAN_IP>:5173/controller).
          if (useSsl && httpBridgePort !== boundPort) {
            companionServer = http.createServer(server.middlewares);
            companionServer.on('upgrade', (req, socket, head) => {
              if (!handleUpgrade(req, socket, head)) {
                // Forward Vite HMR upgrades so hot reload works seamlessly on the HTTP bridge
                httpServer.emit('upgrade', req, socket, head);
              }
            });
            companionServer.on('error', (err) => {
              console.warn(`  Pont HTTP ${httpBridgePort} ignoré (${err.message})`);
            });
            companionServer.listen(httpBridgePort, '0.0.0.0', () => {
              console.log(`  Pont HTTP local  : http://localhost:${httpBridgePort} (WS partagé avec :${boundPort})\n`);
            });
          } else {
            console.log('');
          }
        });

        httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
          // Never intercept Vite HMR WebSocket upgrades.
          handleUpgrade(req, socket, head);
        });
      }

      wss.on('connection', (ws) => {
        clients.set(ws, { role: 'game', ws });

        ws.on('message', (raw) => {
          let data: Record<string, unknown>;
          try {
            data = JSON.parse(String(raw)) as Record<string, unknown>;
          } catch {
            return;
          }

          const meta = clients.get(ws);
          if (!meta) return;

          if (data.type === 'hello' && (data.role === 'game' || data.role === 'controller')) {
            meta.role = data.role;
            broadcastControllerStatus();
            return;
          }

          if (data.type === 'ping') {
            safeSend(ws, JSON.stringify({ type: 'pong', t: data.t }));
            return;
          }

          if (meta.role === 'controller' && (data.type === 'input' || data.type === 'rtt')) {
            const payload = JSON.stringify(data);
            for (const target of clients.values()) {
              if (target.role === 'game') {
                safeSend(target.ws, payload);
              }
            }
            return;
          }

          if (meta.role === 'game' && data.type === 'config') {
            const payload = JSON.stringify(data);
            for (const target of clients.values()) {
              if (target.role === 'controller') {
                safeSend(target.ws, payload);
              }
            }
          }
        });

        ws.on('close', () => {
          const meta = clients.get(ws);
          clients.delete(ws);
          if (meta?.role === 'controller') {
            broadcastControllerStatus();
          }
        });

        ws.on('error', () => {
          const meta = clients.get(ws);
          clients.delete(ws);
          if (meta?.role === 'controller') {
            broadcastControllerStatus();
          }
        });
      });

      server.httpServer?.once('close', () => {
        companionServer?.close();
        wss.close();
      });
    },
  };
}
