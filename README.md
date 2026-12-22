# Media Review for Mac

This native viewer uses AppKit and AVFoundation. It opens a local movie or still directly. No HTTP service, proxy movie or upload is used. It runs separately from the Media Review chat plugin.

## Media Review 0.2.4 and Review Link 0.3.0
The timeline shows the current frame on the left and the total frame count on the right. The first frame is 1. PDF reports and chat notes retain timecodes.

This release ships as source. For the native app, use macOS 13 or later with a compatible Swift toolchain. For the button and chat feedback, install Codex Desktop with MCP Apps, the Codex CLI and Node.js 20+. To build locally without an Apple account, run the following in a terminal.

```sh
git clone --branch mac-app-v0.2.4 --single-branch https://github.com/iDexFX/codex-media-review.git "$HOME/media-review-mac-0.2.4"
cd "$HOME/media-review-mac-0.2.4"
./install-mac.sh
open "$HOME/Applications/Media Review.app"
```

Quit any older copy before installing. If using the release ZIP, extract it to a permanent folder and run the last two commands from that folder. The installer uses a local marketplace, so keep the folder. The local build uses an ad hoc signature. For a stable identity across rebuilds use the certificate option below.

Restart Codex Desktop and start a new chat. Ask for a Mac review of a local file, for example "Use $review-mac to show /absolute/path/to/clip.mov". Click Review below the preview. Use Send to chat to return feedback to that chat. Opening a file directly in Finder gives you Copy notes instead.

The comments list expands the window when space allows. Otherwise it overlays the right edge without scaling the media. Hover over the buttons for shortcuts.

## Build with an Apple Development certificate
Use a Mac with Swift 6.2 or compatible Xcode command line tools. Choose the Apple Development certificate once per checkout. Run `security find-identity -v -p codesigning` and put the 40-character fingerprint from the desired Apple Development entry on a single line in `.signing-identity`. This file is ignored by Git. The private key stays in Keychain.

Run `./build.sh`, quit the old viewer and copy `build/Media Review.app` to `~/Applications`. The build signs with Hardened Runtime and verifies the signature before copying it into the build directory. If the certificate is missing or expired the build stops. Keep the bundle ID and team stable for local updates. When rotating the certificate, update the fingerprint explicitly. For external distribution, use a separate Developer ID Application signing and notarization workflow.

For the optional Codex Desktop inline button, run the following from the source directory with Node.js 20+ available.

```sh
codex plugin marketplace add "$PWD"
codex plugin add review-link@idexfx-mac
```

Open a fresh thread after installation. The review-mac skill pairs the original preview with a small inline Review button. Pressing Review uses an app-only MCP action to open the bound document in Media Review. No HTTP service, file preview panel or model message is involved in this action. Codex may ask for permission. Rendering or restoring the button never launches the viewer. The older .idexreview file handler remains available for existing links, which can still open a panel.

## Create a review
In a Codex thread, run the following command using the actual local media path. The current thread ID is taken from CODEX_THREAD_ID. The optional second argument is a human-readable label for the destination.

```sh
"$HOME/Applications/Media Review.app/Contents/MacOS/MediaReview" --link "/absolute/file.mov" "Chat title"
```

Show the original in chat, then call `review_link.show_review_button` with `shortcut` set to the filename from the second output line. The first output line is a native URL for macOS. Neither value should be used as a Markdown link. Both stay on this Mac. For explicit UI tests, `verifyButton: true` requests a local ready receipt containing the shortcut ID and timestamp. Normal reviews do not use this diagnostic. To open without chat integration use File → Open or Finder → Open With. Local-only windows provide Copy notes.

## Review
Use the timeline or arrows to step through samples. Shift + Left or Right jumps through marked frames. Space plays with original audio, M mutes. B, A, E and P select brush, arrow, ellipse and pin. N adds a text-only note. Select a pin or use the inline chevrons to edit its comment. C opens the comments list. Enter finishes an edit. Escape cancels the current text edit. The bottom row edits the selected annotation, also when the sidebar is open. If nothing is selected, use Comment on frame to start a frame note. Clip note or Image note opens the separate whole-file note, and the dot indicates saved text. Click Done or press Return to return. Click anywhere on a comment card except Delete to jump to its frame. Click the text to edit it in place. Undo and redo apply to mark additions and removals. V toggles marks. R collapses controls. Use 1 for native pixels, 0 to fit, + and − to zoom, middle mouse drag or Option-drag to pan even at Fit and F for full screen. PDF opens a native save dialog and leaves existing files untouched.

Send to chat queues the notes via the installed Codex CLI, then opens the linked conversation. This starts a conversation turn when Codex processes the queue. A queue receipt does not guarantee delivery. All marks use 1-based frame numbers and source pixel coordinates measured from the top left. The message shows frame numbers, timecodes and comments. Brush marks include their bounds. Full stroke coordinates and oversized reviews are kept in private local JSON snapshots referenced in the message. Review links never accept a file path or target thread in the URL. Only private local records bind the media and destination. Treat these links as private.

## Local data
Links reside in ~/.codex/media-review-links. Sessions, automatic saves and large feedback snapshots live under ~/Library/Application Support/iDexFX Media Review. Notes are grouped by conversation, path and file revision. Generating a fresh link for the same revision and conversation restores existing work. Replacing a file requires a new link. Keep originals accessible. Video playback and image format support depend on installed macOS decoders. This version targets short clips.

## Tests
Run `node --test Tests/link.test.cjs` and `Tests/run.sh` on a Mac with FFmpeg. The latter uses a synthetic 71-frame fixture with audio, or an optional 1920 × 804 25 fps 71-frame MOV. It creates private temporary reports in build and never submits a message. Do not distribute test outputs or local session files.
