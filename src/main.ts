import './style.css';
import { GameEngine } from './core/GameEngine';

const canvas = document.querySelector<HTMLCanvasElement>('#game-canvas');
const uiRoot = document.querySelector<HTMLElement>('#ui-root');

if (!canvas || !uiRoot) {
  throw new Error('Impossible d’initialiser le canvas ou l’interface.');
}

const engine = new GameEngine(canvas, uiRoot);
engine.start();

// Expose clean teardown on Vite HMR
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    engine.dispose();
  });
}
