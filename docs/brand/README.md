# Brand

![safe-fetch: a white fox holding a glowing jewel under a red torii gate at night](social-preview.png)

## The idea

**Tama, the shrine fox.** In Japan, the white foxes of Inari shrines are messengers and guardians, and
their statues often carry something in the mouth, such as a key, a scroll or a round jewel. That is
this project: a messenger that guards the gate.

| In the artwork       | In the product                                  |
| -------------------- | ----------------------------------------------- |
| The fox              | Goes out and brings the page back               |
| The jewel            | The page it fetched                             |
| The torii gate       | The security guard every request passes through |
| Red eyes in the dark | The internal addresses and attacks it refuses   |

_Tama_ (玉) means "ball" or "jewel". It names the character, not the product.

## Name

| Use                                           | Write                   |
| --------------------------------------------- | ----------------------- |
| The project, in the logo and in text          | `safe-fetch`            |
| The npm package, repository and commands      | `safe-fetch-mcp-server` |
| Display name where a listing needs title case | Safe Fetch              |

Don't call the project "Kitsune". Several other security and MCP projects already use that name.

## Lines

- **Tagline:** Fetches the web. Leaves your network alone.
- **Description:** A secure-by-default MCP server for AI agents.

## Files

| File                                       | Use                                               |
| ------------------------------------------ | ------------------------------------------------- |
| [`logo-light.svg`](logo-light.svg)         | Logo for light backgrounds, and the README header |
| [`logo-dark.svg`](logo-dark.svg)           | Logo for dark backgrounds                         |
| [`icon.svg`](icon.svg)                     | Icon at 32 px and above, on any background        |
| [`icon-small.svg`](icon-small.svg)         | Simplified icon below 32 px, for favicons         |
| [`icon-512.png`](icon-512.png)             | Icon where SVG isn't accepted                     |
| [`mark.svg`](mark.svg)                     | The fox alone, on Night or other dark colours     |
| [`social-preview.png`](social-preview.png) | Link previews, 1280 × 640                         |
| [`social-preview.svg`](social-preview.svg) | Editable source of the scene                      |

- Leave clear space around the logo of at least a quarter of the icon's height.
- Don't put `mark.svg` on a light background. Use the icon.
- Don't recolour, tilt or add effects, and don't remove the jewel or the torii mark.

## Colour

| Name   | Hex       | Use                                             |
| ------ | --------- | ----------------------------------------------- |
| Shrine | `#E5432D` | Main colour: the gate and the icon              |
| Night  | `#17152F` | Dark backgrounds, and text on light backgrounds |
| Dusk   | `#43306F` | The lower end of the night-sky gradient         |
| Snow   | `#FBFAF5` | The fox, and text on Night or Dusk              |
| Jewel  | `#D8F03C` | The accent. Never text on white                 |

Contrast: Snow on Night is 17.0:1, Jewel on Night 13.9:1 and Snow on Dusk 10.6:1. Shrine on white is
4.1:1, so use it only for large text there. Jewel on white is 1.3:1.

## Type

- **[Gabarito](https://fonts.google.com/specimen/Gabarito)** (SIL Open Font License): Bold for the
  logo and headlines, Medium for short supporting lines. Text in the artwork is already outlined, so
  the files need no font.
- **Everything else:** the platform's default sans-serif and monospace.

## Voice

Plain, specific and calm. Say what the server does and what it doesn't, and link to the test.

| Write                                     | Not                             |
| ----------------------------------------- | ------------------------------- |
| Every redirect is checked again.          | Military-grade SSRF protection. |
| This doesn't prevent prompt injection.    | Keeps your AI 100% safe.        |
| Refused: "10.0.0.5" is a private address. | The fox says no!                |

Keep the fox in the artwork, and out of errors, security docs and advisories. Inari worship is a living
tradition, so keep Tama dignified: no jokes, costumes or parody.
