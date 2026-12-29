# Alpine Descent 3D

**Jouer en ligne :** https://davattar.github.io/alpine-descent/  
**Portail Resume :** https://davattar.github.io/resume/

Jeu de descente alpine 3D en **Ski** et **Snowboard** développé avec **Three.js**, **TypeScript** et **Vite**, jouable au clavier (AZERTY), à la manette physique (Gamepad API) et avec un **iPhone comme manette sans fil** (mode horizontal tactile + gyroscope).

## Fonctionnalités
- **3 pistes sélectionnables en direct** avec **tremplins sculptés (kickers)** :
  - **Verte** (*Vallée Blanche*) — boulevard damé large, 4 petits tremplins
  - **Rouge** (*Aiguille Rouge*) — pente soutenue, 8 tremplins alpins
  - **Noire** (*Le Mur Noir*) — couloir raide, 11 tremplins Big Air
- **Modes** : Descente libre & **Slalom chrono** (36 portes géantes rouge/bleu)
- **Physique alpine 120 Hz** : gravité projetée sur la normale, carving vs dérapage, traces persistantes dans la neige, gerbes de poudreuse, animation articulée et audio procédural (Web Audio API)
- **Panneau de réglage temps réel (`lil-gui`)** masqué par défaut (touche **`H`**)
- **Double transport iPhone automatique** :
  - En local (`npm run dev`) : relais WebSocket intégré (HTTPS `5173` + pont HTTP `5174`)
  - En ligne (GitHub Pages) : **WebRTC P2P (PeerJS)** automatique via QR code `?peer=...` — 100 % gratuit, vrai HTTPS officiel pour le gyroscope Safari iOS

## Lancer en local
```bash
npm install
npm run dev
```
- Jeu local : `https://localhost:5173` (et pont HTTP `http://localhost:5174`)
- Manette iPhone (Wi-Fi local) : scanne le **QR code** affiché sur l'écran d'accueil

## Commandes (AZERTY)
| Action | Clavier | Manette |
| --- | --- | --- |
| Virage / Carre | `Q` / `D` ou `←` / `→` | Stick gauche |
| Schuss / Poids avant | `Z` ou `↑` | Stick gauche haut |
| Frein / Dérapage | `S` ou `↓` | `LT` / `L2` |
| Saut | `Espace` | `A` / `Croix` |
| Ski ↔ Snowboard | `M` | `Y` / `Triangle` |
| Caméra TPS ↔ FPV | `C` | `X` / `Carré` |
| Recommencer | `R` | `Start` |
| Réglages (`lil-gui`) | `H` | — |

## Publier gratuitement sur GitHub Pages
1. Initialise et pousse ce dossier sur un dépôt GitHub (branche `main`) :
   ```bash
   git init
   git add .
   git commit -m "Alpine Descent 3D"
   git branch -M main
   git remote add origin https://github.com/<TON_PSEUDO>/alpine-descent.git
   git push -u origin main
   ```
2. Sur GitHub : **Settings → Pages → Build and deployment → Source : GitHub Actions**.
3. Le workflow [.github/workflows/deploy-pages.yml](.github/workflows/deploy-pages.yml) compile et publie automatiquement le site en HTTPS à l'adresse `https://<TON_PSEUDO>.github.io/alpine-descent/`.
   - La manette iPhone bascule automatiquement en **WebRTC P2P** via le QR code !
