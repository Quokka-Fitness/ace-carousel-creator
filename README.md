# ACE Carousel Creator

Turn a topic, your draft copy, or your own photos into an editable carousel for [ACE: Aesthetic Carousel Editor](https://apps.apple.com/me/app/ace-aesthetic-carousel-editor/id6774778685). Claude writes the copy and lays out the slides. The plugin checks the layout against ACE's native format and packages it as a `.carousel` project. Import the file in ACE through **Projects → Import** or **Templates → Import**, keep editing text, photos, shapes, stickers, and frames, then export the slides as images for sharing.

## What you get

- 1 to 20 slides in square 1:1, portrait 4:5 or 3:4, story 9:16, or landscape 1.91:1.
- Text, shapes, photo slots, photo grids, and frames that stay editable in ACE, plus fonts and stickers from ACE's built-in catalog.
- Your own photographs packaged inside the project when your client can upload selected files and you approve sending them to Quokka.
- Your own TTF/OTF fonts embedded in the project the same way, unchanged, so the text keeps its typeface on every device. Fonts whose licence forbids embedding are refused.

## Example

Ask Claude to “Create a four-slide portrait carousel about my morning run. Use my photo on the cover and leave room for a route map on slide three.” Open the resulting `.carousel` project in ACE on your iPhone or iPad.

## What the plugin runs and sends

Quokka Tech L.L.C-FZ operates the remote MCP server at https://mcp.quokka.software/mcp. Claude sends the slide text, layout and filename to this server to validate the layout, render previews and create the editable project. The plugin includes no local build engine. Anyone with the private project link can download the project during its 24-hour lifetime.

If you approve a photo upload, Claude sends the selected originals to Quokka using one-time upload links. Original files may include location metadata. Source uploads expire after an hour or a server restart. Fonts you approve travel the same way and are packaged unchanged inside the project, so anyone with the project link also receives the font file; embed only fonts you may share. If you prefer to keep photos on your device, ask for empty photo slots and fill them in ACE. See the [privacy policy](https://mcp.quokka.software/privacy).

## Limitations

- Photographs attached in claude.ai chat cannot be packaged: the hosted server cannot download Claude attachments. Projects made in chat get intentional empty photo slots that you fill in ACE.
- Video is not packaged.
- Text does not wrap automatically, so Claude places line breaks itself.
- Previews from the hosted connector are drawn with a portable Skia renderer and can differ slightly from export in ACE. Check the final slides in ACE. iOS system fonts such as Snell Roundhand are drawn with a bundled stand-in in these previews.

## Support and policies

- Documentation: [mcp.quokka.software/docs](https://mcp.quokka.software/docs)
- Support: [quokka.software/support](https://quokka.software/support) or support@quokka.software
- Privacy policy: [mcp.quokka.software/privacy](https://mcp.quokka.software/privacy)
- Terms of service: [mcp.quokka.software/terms](https://mcp.quokka.software/terms)

## License

See [LICENSE](LICENSE) for the proprietary license terms.
