# Media Review

Draw on an image or pause a video and pin feedback to a frame. Send coordinates, strokes and comments to the current Codex conversation.

## Requirements

Use Codex Desktop with MCP Apps, the Codex CLI, Node.js 20+ and ffprobe on PATH. The local stdio server sends original bytes directly to the inline player through MCP resources. The player decodes H.264 samples with WebCodecs and draws the source frame and annotations on separate canvases. When the client lacks a compatible decoder, FFmpeg can supply uncompressed I420 frames through the same local connection. This slower path requires FFmpeg with fd protocol support. Video playback is silent. No local HTTP server or external media hosting is required. PDF export needs FFmpeg, Python 3, ReportLab and Arial or DejaVu Sans. No npm install is required.

## Install from GitHub

Run these commands in a terminal, then start a new Codex chat.

```sh
codex plugin marketplace add iDexFX/codex-media-review --ref main
codex plugin add media-review@idexfx-tools
```

For local testing, run the following from a checkout instead.

```sh
codex plugin marketplace add "$PWD"
codex plugin add media-review@idexfx-tools
```

## Automatic previews

Start a new chat and send an image or video on its own. If your client requires text, type “review” or “ревью”. For a file already on disk, send its path alone. The skill runs after you send the message. Dragging a file into an unsent draft does not launch a player. An existing task for the attachment takes priority. Codex can select Media Review automatically when presenting media, including generated images. Select **Review** below the media, then choose Brush, Arrow, Ellipse or Pin and use Send to chat. For plain output ask for “the original file only”.

Skill selection depends on the conversation and client. If the preview is missing, ask “Use $media-review to show this image.”

### Optional global preference

For more consistent previews across projects, ask Codex once in a new chat after installation.

> Use $media-review to enable the global Media Review preference.

If you enabled the preference in v0.2.1, repeat the enable request once to update the original managed block. Custom edits are preserved.

To remove the added instruction, ask before uninstalling the plugin.

> Use $media-review to disable the global Media Review preference.

Start a new chat after either change. Removing the preference still allows automatic skill selection. Installation alone leaves your instructions untouched.

From a checkout you can also run the following command. Replace `enable` with `disable` to remove the managed block.

```sh
node plugins/media-review/skills/media-review/scripts/preference.cjs enable
```

This edits only the marked block in `$CODEX_HOME/AGENTS.md` (default `~/.codex/AGENTS.md`). Setup stops if it detects an existing Media Review command or a nonempty global `AGENTS.override.md`. Project instructions can take precedence.

## Dock and comments

New previews start with the tools hidden. Select **Review** on the left below the media to pause at the current frame and open the tools. **Collapse** stays on the left, with the filename and media details on the right. It hides the drawings and controls while keeping your place and edits.

With the sidebar closed, pause on a marked frame or jump to its marker to edit comments directly below the tools. Enter finishes editing, Shift+Enter adds a line, and Escape cancels the current edit. Adding a pin focuses its inline comment. Only **Send to chat** submits feedback.

Select the speech bubble beside the general comment field to open the comments panel. The counter shows the number of annotations. Choose a frame number to jump to it, then edit its comment in place. Close the panel to restore the full video width. On narrow screens the panel appears below the image.

## Marked frames and PDF

New previews and PDF reports use a dark background by default. This applies only to the review interface and report pages. Source colors are unchanged.

Use the chevrons flanking **−1** and **+1** to jump through distinct annotated frames in chronological order. Navigation wraps around. Select a numbered comment to jump directly to its frame.

Select **PDF** beside the eye icon to save a new report in your Downloads folder. The local exporter reads the original media, groups annotations by frame and includes comments and timestamps. The PDF action does not start a conversation turn. With no annotations it exports the current frame. The first frame displays as 1 in the player and report. Excerpts use local frame numbers. Keep the original accessible until export finishes.

PDF export additionally needs Python 3 with ReportLab and Arial or DejaVu Sans. These dependencies are only used during export. The player and cache tools require no Python.

## Source files and annotations

The MCP tool `show_review` accepts a single absolute local media path. The model-visible result contains a short status. The app receives an opaque reference and reads the file into memory. For an explicit playback test, the optional verifyPlayback flag stores local status, decoder code, dimensions, the number of frames tested and chat capability in a .check file. The check opens and closes the controls without submitting feedback. It also decodes the entire clip once for WebCodecs videos up to 100 frames and 2.5 million pixels per frame, then restores frame one. Only the annotations and media identifiers are submitted with **Send to chat**. The plugin does not create a proxy video. The client can cache data independently. Opening a video requires enough memory for the complete file.

Keep the file at the same path. A private directory under `$CODEX_HOME/media-review/sessions` (normally `~/.codex/media-review/sessions`) holds local path and version records plus saved annotations. Moving or replacing the source invalidates the player. A new review creates a new set of notes. Deleting the records breaks existing players. The server checks the original file version before each read.

## Legacy video preview storage

The Dock can show **Delete previews older than 30 days…** below the comment field. The button requests a current report in chat. Confirm the selection before deletion. Existing previews are snapshots and may show an outdated button.

Cache checks reuse a small local yes/no result for 24 hours. On a cache miss the scan runs independently, checks up to 64 additional entries after the first match and reads at most 16 KiB per eligible HTML file. The button estimates logical file sizes from metadata. An incomplete scan shows a lower bound. Actual freed disk space can differ. If encoding finishes first, the result is available for the next preview. No periodic service runs during playback. Cleanup invalidates the saved result.

Ask “How much space do my Media Review videos use?” or “Clean up video previews older than 60 days.” No automatic deletion runs. Embedded video previews are part of chat history. Deleting one permanently may break playback in that conversation.

From a checkout, run this read-only report. Omit `--days 60` for the default 30 days since last modification.

```sh
node plugins/media-review/skills/media-review/scripts/cache.cjs --days 60
```

Check the listed paths. To permanently delete that selection, repeat the command with `--delete REPORT_ID` using the returned `reportId`. A changed selection requires a new report. The scan covers recognizable video preview HTML under `$CODEX_HOME/visualizations` (default `~/.codex/visualizations`). It skips stills, original videos and linked files. It does not measure Codex attachment storage.

## Updates

On the first review and once 24 hours have elapsed since the previous attempt, the builder checks the latest stable GitHub Release for iDexFX/codex-media-review. A newer stable version can be reported in the tool result. The legacy builder prints its notice to stderr. Nothing is installed automatically.

The public GitHub API request runs alongside media loading with a 1.2 second timeout. It sends the plugin version in the User-Agent and no media, filenames, comments or credentials. Offline builds still work. If the repository is private, unpublished or has no stable release, the check stays silent. The attempt timestamp and any newer tag are stored in `$XDG_CACHE_HOME/codex-media-review/updates.json` (default `~/.cache/codex-media-review/updates.json`). Failed attempts also count toward the 24-hour interval.

To disable checks and cache access, set this variable in the environment that runs the builder.

```sh
export MEDIA_REVIEW_NO_UPDATE_CHECK=1
```

Unset it to resume checks. To run local tests with synthetic media and mocked requests, use `node --test test/*.cjs` from the repository root.

For GitHub installations, refresh the marketplace and check the installed version.

```sh
codex plugin marketplace upgrade idexfx-tools
codex plugin list
```

Open a fresh chat after refreshing. If your client retains a cached version, restart it and reinstall the plugin from the refreshed catalog. Earlier previews are snapshots. Generate another preview to use new controls.

## Scope

Use browser-decodable MOV, MP4, M4V, WebM, PNG, JPEG or WebP files. Codec support depends on the client. Unsupported codecs are never silently converted. The old Visualize builder is available only for explicitly requested compressed previews. Frame numbers are estimates for variable frame rates. The interface defaults to English regardless of the chat language. Set `MEDIA_REVIEW_LANGUAGE=ru` for Russian controls when building a preview. With focus on a player button, Left and Right step through frames. Hold Shift to jump between marked frames. The host can request confirmation before sending feedback.

## Integration checks

Run `node test/mcp-integration.mjs` to check a synthetic movie through a separate ephemeral Codex app-server. You can also pass an absolute movie path. Run `node test/browser.js` with Playwright and Chrome installed to exercise the Dock with a simulated parent, including message contents. This check never sends a real chat message. Verify the actual inline UI in a fresh Codex Desktop chat after installation.

## Releases

Develop on a separate branch. Test still and clip previews, increment the version in plugins/media-review/plugin.json, merge into main and publish a stable GitHub Release tagged `vMAJOR.MINOR.PATCH`. A tag alone does not trigger a notice. Git installs tracking main follow the branch, not the newest release tag.

## License

[Media Review License 1.0](LICENSE) permits free personal and commercial use, including paid client work and internal modifications. You can share or sell your deliverables. Reselling the plugin or redistributing it externally, including modified versions, requires written permission. Share the GitHub link with other users so they can install it directly.
