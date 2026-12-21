# Media Review

Draw on an image or pause a video and pin feedback to a frame. Send coordinates, strokes and comments to the current Codex conversation.

## Requirements

Use a Codex desktop client with Visualize and interactive follow-up messages, plus the Codex CLI, Node.js 18+, FFmpeg with libx264 and ffprobe on PATH. The plugin does not change the built-in media viewer. The preview embeds a compressed copy of the media in the chat. The builder runs locally and uses no external hosting.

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

Start a new chat and ask “Use $media-review to annotate this image.” Select Brush, Arrow, Ellipse or Pin. Use Send to chat to submit feedback.

## Updates

On the first preview build and once 24 hours have elapsed since the previous attempt, the builder checks the latest stable GitHub Release for iDexFX/codex-media-review. It prints a notice to stderr if a newer stable version is available. The skill relays the notice in chat. Nothing is installed automatically.

The public GitHub API request runs alongside conversion with a 1.2 second timeout. It sends the plugin version in the User-Agent and no media, filenames, comments or credentials. Offline builds still work. If the repository is private, unpublished or has no stable release, the check stays silent. The attempt timestamp and any newer tag are stored in `$XDG_CACHE_HOME/codex-media-review/updates.json` (default `~/.cache/codex-media-review/updates.json`). Failed attempts also count toward the 24-hour interval.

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

Short, silent video previews and stills must fit the inline size limit. Use short excerpts for long clips. Frame numbers are estimates for variable frame rates. English and Russian controls are included. The host can request confirmation before sending feedback.

## Releases

Develop on a separate branch. Test still and clip previews, increment the version in plugins/media-review/plugin.json, merge into main and publish a stable GitHub Release tagged `vMAJOR.MINOR.PATCH`. A tag alone does not trigger a notice. Git installs tracking main follow the branch, not the newest release tag.

## License

[Media Review License 1.0](LICENSE) permits free personal and commercial use, including paid client work and internal modifications. You can share or sell your deliverables. Reselling the plugin or redistributing it externally, including modified versions, requires written permission. Share the GitHub link with other users so they can install it directly.
