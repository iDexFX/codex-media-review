---
name: media-review
description: Show an image, shot, render or short video for in-chat visual feedback with drawing tools and frame-specific comments. Use for review or markup requests in Codex with Visualize. Skip ordinary image generation and final exports unless feedback is requested.
---

Use the installed Visualize skill and follow its current inline output requirements. This workflow needs interactive HTML with the host follow-up message API. If unavailable, explain the limitation and show a static preview when possible.

Choose the requested local image or short video. Run the following from the directory containing this SKILL.md, using a fresh lowercase hyphenated output name in the current thread's visualization directory.

```sh
node scripts/build.cjs "/absolute/path/to/source" "/absolute/path/to/frame-review.html"
```

If the builder prints a Media Review update notice on stderr, briefly mention the available version and release link in the user's language alongside the preview. Never install an update without a request. To skip checks, set `MEDIA_REVIEW_NO_UPDATE_CHECK=1` for the builder. Do not retry failed checks or request network access solely for updates.

Check the output with the Visualize validator if available and include the inline result in wide mode. Deliver requested originals separately. The preview is compressed and silent. For oversized clips, make a short excerpt or selected stills with FFmpeg and identify the original start time. Never overwrite source media.

When feedback arrives, match the source filename and revision. Coordinates use original pixel dimensions with the origin at top left. Frame indices start at zero. Arrows run from first point to last. Apply any excerpt offset. Distinguish pending widget state from submitted feedback and avoid reapplying earlier marks. A comment alone does not approve a revision.
