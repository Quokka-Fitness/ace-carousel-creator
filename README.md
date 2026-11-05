# ACE Carousel Creator

Turn a topic, your draft copy, or your own photos into an editable carousel for [ACE: Aesthetic Carousel Editor](https://apps.apple.com/me/app/ace-aesthetic-carousel-editor/id6774778685). Claude writes the copy and lays out the slides. The plugin checks the layout against ACE's native format and packages it as a `.carousel` project. Import the file in ACE through **Projects → Import** or **Templates → Import**, keep editing text, photos, shapes, stickers, and frames, then export the slides as images for sharing.

## What you get

- 1 to 20 slides in square 1:1, portrait 4:5 or 3:4, story 9:16, or landscape 1.91:1.
- Text, shapes, photo slots, photo grids, and frames that stay editable in ACE, plus fonts and stickers from ACE's built-in catalog.
- Your own photographs packaged inside the project when Claude can read them from your computer (Claude Code and Cowork).

## Install

**Claude Code.** Run this inside a session:

```
/plugin install ace-carousel-creator --marketplace Quokka-Fitness/ace-carousel-creator
```

Or from your shell:

```sh
claude plugin marketplace add Quokka-Fitness/ace-carousel-creator
claude plugin install ace-carousel-creator@quokka-software
```

The plugin needs Node.js 22 or later. When you install it, Claude Code installs its npm dependencies from `package-lock.json`.

**claude.ai and Cowork.** Add ACE Carousel Creator from the directory on claude.ai. A plugin added there is also available in your Claude Code sessions.

## Use it

Ask in your own words, for example: *Create a 4-slide 4:5 carousel for ACE about my morning run, with ~/Desktop/run.jpg on the first slide.* You can also start it with `/ace-carousel-creator:create-carousel`. Claude returns a `.carousel` file; open it on your iPhone or iPad and import it in ACE.

## What the plugin runs and sends

- **On your computer (Claude Code and Cowork).** The skill runs the plugin's Node.js scripts. `scripts/get-spec.mjs` reads the bundled format rules and catalog. `scripts/build-carousel.mjs` validates the layout and writes the `.carousel` file to your working folder. Photographs you name are read from disk, rotated to their stored orientation, and re-encoded locally without embedded metadata. Nothing is uploaded in this mode. `scripts/render-carousel.mjs` draws previews only on a Mac where ACE's internal renderer is configured through `CAROUSEL_RENDERER_CONFIG`; the portable renderer's resources are not part of this plugin, so elsewhere it stops with an error. If the dependencies are missing, the skill may run `npm ci --ignore-scripts`, which downloads the packages listed in `package-lock.json` (`@modelcontextprotocol/sdk`, `@napi-rs/canvas` with its prebuilt Skia binary, `fflate`, `sharp` with its prebuilt libvips binary, `yaml`, `zod`) from the npm registry. `@napi-rs/canvas` is used only by the hosted server's preview renderer.
- **The hosted connector.** The plugin declares the remote MCP server `carousel-creator` at `https://mcp.quokka.software/mcp`, operated by Quokka Tech L.L.C-FZ, with the tools `get_carousel_spec`, `validate_carousel`, `create_carousel`, `render_carousel`, and `prepare_photo_upload`. Claude uses it in claude.ai chat, where scripts cannot run, and may also call it in Claude Code and Cowork. When it does, Claude sends the server the slide text and layout and a project filename. The server returns the rules and catalog, validation results, PNG previews of the slides, or a download link for the packaged project. When the local scripts cannot run, Claude can upload photographs from your computer to one-time links from `prepare_photo_upload` with `curl`. The server only packages them into your project and never serves them back. Projects and uploaded photographs are held in server memory for up to one hour, or less if the server restarts. The [privacy policy](https://mcp.quokka.software/privacy) describes processing and retention in full.
- The plugin asks for no account or API key, reads no credentials, and sends no analytics.

## Limitations

- Photographs attached in claude.ai chat cannot be packaged: the hosted server cannot download Claude attachments. Projects made in chat get intentional empty photo slots that you fill in ACE.
- Video is not packaged.
- Text does not wrap automatically, so Claude places line breaks itself.
- Previews from the hosted connector are drawn with a portable Skia renderer and can differ slightly from export in ACE. Local packaging in Claude Code does not draw previews unless ACE's native renderer is configured on a Mac. Check the final slides in ACE.

## Support and policies

- Documentation: [mcp.quokka.software/docs](https://mcp.quokka.software/docs)
- Support: [quokka.software/support](https://quokka.software/support) or support@quokka.software
- Privacy policy: [mcp.quokka.software/privacy](https://mcp.quokka.software/privacy)
- Terms of service: [mcp.quokka.software/terms](https://mcp.quokka.software/terms)

## License

Proprietary. You may install and run the plugin unmodified; see [LICENSE](LICENSE) for the terms.
