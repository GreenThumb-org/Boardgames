# Custom Friend Tile Designs

Put funny photos of your friends into this folder (`PaiSho/assets/custom/`) so anyone opening your GitHub Pages link automatically sees them when **Custom Designs** is enabled.

## Two Easy Ways to Add Photos

### Option 1: Use the In-Game Custom Tile Studio (Easiest)
1. Open **Pai Sho** in your browser and click **Custom Tile Studio** on the start screen (or top bar).
2. Upload or drag-and-drop images onto any of the 12 tile slots. Photos are automatically center-cropped into squares so you can preview them immediately in a game.
3. Click **Export Pack (.zip)** to download `paisho-custom-tiles.zip`.
4. Extract the files into `PaiSho/assets/custom/` (replacing `config.js`) and commit/push to GitHub.

### Option 2: Manual Setup
1. Copy up to 12 image files (`.png`, `.jpg`, `.jpeg`, `.webp`) into `PaiSho/assets/custom/`.
2. Open `PaiSho/assets/custom/config.js` and enter each filename next to its tile slug:

| Tile ID | Slug | Skud Tile | Move |
| :--- | :--- | :--- | :--- |
| `R3` | `rose` | Rose (Red 3) | 3 |
| `R4` | `chrysanthemum` | Chrysanthemum (Red 4) | 4 |
| `R5` | `rhododendron` | Rhododendron (Red 5) | 5 |
| `W3` | `jasmine` | Jasmine (White 3) | 3 |
| `W4` | `lily` | Lily (White 4) | 4 |
| `W5` | `white_jade` | White Jade (White 5) | 5 |
| `LOTUS` | `white_lotus` | White Lotus (Special) | 2 |
| `ORCHID` | `orchid` | Orchid (Special) | 6 |
| `ROCK` | `rock` | Rock (Accent) | — |
| `WHEEL` | `wheel` | Wheel (Accent) | — |
| `KNOTWEED` | `knotweed` | Knotweed (Accent) | — |
| `BOAT` | `boat` | Boat (Accent) | — |

Any tile left blank (`''`) automatically falls back to its built-in default design.
