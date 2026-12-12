<p align="center">
  <img src="desktop/assets/feedforge.png" alt="FeedForge" width="96" />
</p>

<h1 align="center">FeedForge</h1>

<p align="center">Create and edit songs for FeedBack.</p>

<p align="center">
  <a href="https://github.com/balki97/FeedForge/releases/latest"><strong>Download</strong></a>
  &nbsp;|&nbsp;
  <a href="https://feedforge.org">Website</a>
  &nbsp;|&nbsp;
  <a href="https://discord.gg/9cUe6cacQN">Discord</a>
</p>

## What it does

- Convert songs to FeedPak files.
- Create FeedPaks from Songsterr links.
- Export songs to Guitar Pro 5 (GP5).
- Generate difficulty levels for guitar and bass charts.
- Split audio into instrument stems.
- Manage and edit your song library.

## Getting started

Download your version from [Releases](https://github.com/balki97/FeedForge/releases/latest):

- **Windows:** Use the Setup EXE for an installed copy that opens directly, or run the portable EXE.
- **macOS (Apple Silicon):** Open the DMG and drag FeedForge into Applications.
- **Linux:** Make the AppImage executable, then open it.

Choose your source files or paste a Songsterr link, select an output folder, and convert.
When reviewing multiple songs in **From Songsterr**, press **Shift + [** for the previous song or **Shift + ]** for the next.
You can also open existing FeedPaks in **Library & editor**.

## Experimental FeedTone conversion

The CLI can preserve original SNG scoring data for the experimental FeedTone companion host.
Run `psarc2feedpak original.psarc -o new.feedpak --preserve-detection-source` from this build.
This retains original events, including simultaneous chord events, and requires the matching
companion host for scoring. Standard conversion keeps its existing chord grouping. Reconvert
from the original PSARC to recover source fields that an older FeedPak discarded.

## Help

Join [Discord](https://discord.gg/9cUe6cacQN) or
[report an issue](https://github.com/balki97/FeedForge/issues).
Include your FeedForge version, operating system, and the error message.
Debug logs are available from **Diagnostics** in the app.

## License

[MIT](LICENSE)
