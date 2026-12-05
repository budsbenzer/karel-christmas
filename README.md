# Weihnachts-Roboter

A Karel-style programming game in German for school kids: write a small program and steer a robot
through a snowy Christmas world. Built with Vite, TypeScript, Three.js and CodeMirror.

## Development

```sh
npm install
npm run dev      # local dev server
npm test         # language, world and level tests
npm run build    # → dist/index.html, one self-contained file
```

## Playing offline

`dist/index.html` contains everything (code, levels, textures, sounds). Copy it to a USB stick or
the laptop and open it directly in the browser; no internet or server is needed.

URL options: `?level=03-zuckerstangen` opens a level, `?q=niedrig|mittel|hoch` forces a quality
preset, `?debug` exposes the game object in the browser console.

## Phones

Laptops and tablets get the side-by-side layout. On phones (`src/ui/mobile.ts`) the world sits
above the program in portrait and beside a slimmer program pane in landscape. A switch shows the
world, both, or only the code. A command bar lets kids build programs by tapping, without the
on-screen keyboard. While the keyboard is open, the app shrinks to the visible area and the world
becomes a strip. Start brings the world back.

## Hosting on GitHub Pages

The workflow in `.github/workflows/pages.yml` builds, tests and publishes the game on every push
to `master` or `main`. One-time setup:

1. Create a repository on GitHub and push this one to it.
2. In the repository: Settings → Pages → Build and deployment → Source: **GitHub Actions**.
3. Push (or run the workflow by hand under Actions). The game appears at
   `https://<user>.github.io/<repo>/`.

## Levels

Levels are text files in `levels/`; see the existing ones for the format (`# Titel:`, `# Ziel:`,
`# Aufgabe:`, `# Tipp:`, `# Code:`, `# Zeichen:`, map, variants separated by `---`).
