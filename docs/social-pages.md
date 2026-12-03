# Connect Facebook Pages to Workspace HQ

This first social connector runs on the existing Windows desktop and its Chrome, Edge or Brave extension. There is no scheduler subscription, server to rent, container or background publishing service. It supports multiple Facebook Pages, five recent published posts per Page, local text drafts, and delivery status. Refresh is manual.

## Run on your PC

From a checkout containing this change, open **Command Prompt** in the repository root. Use the existing Node installation (Node 24 or 25 recommended for the local MCP server).

For a first install or a repair, save your work and right-click the **WorkspaceHQ** icon in the Windows notification area (under the **^** arrow if hidden), then choose **Quit**. Closing the window leaves the app running in the tray. Run:

```bat
npm ci --include=dev --prefix dashboard && npm start --prefix dashboard
```

For later launches, run `npm start --prefix dashboard` on its own.

**If Windows reports EBUSY on electron/dist/icudtl.dat:** Windows still has the file open. An interrupted clean install can leave the local Electron command missing. Quit WorkspaceHQ as above and rerun the combined command. If the lock returns, open [Microsoft Process Explorer](https://learn.microsoft.com/en-us/sysinternals/downloads/process-explorer), choose **Find → Find Handle or DLL**, and search for `icudtl.dat`. Match the result to this checkout’s `dashboard\node_modules\electron\dist\icudtl.dat`, close its owning process, then retry.

1. Load the repository's `browser-bridge` directory as an unpacked extension in your browser. If you already have it, reload that extension and restart Workspace HQ. Open the extension, expand **Settings**, choose **Pair with WorkspaceHQ**, and match the displayed code.
2. In [Meta Graph API Explorer](https://developers.facebook.com/tools/explorer/), select your own Meta app. Authorize a user with the Page's create-content task. Request `pages_show_list`, `pages_read_engagement` and `pages_manage_posts`, then use the token menu to select the specific **Page access token**. Meta determines eligibility and any review requirements for accounts outside your app roles. [Meta's token guide](https://developers.facebook.com/docs/graph-api/guides/explorer/) · [Page publishing requirements](https://developers.facebook.com/docs/graph-api/reference/page/feed/)
3. Open the extension's **Facebook Pages**, paste the token there and choose **Connect Page**. Repeat for other Pages. The extension verifies which Page each token represents. It keeps tokens in extension session storage until you disconnect, reload the extension or restart the browser. Reconnect after a restart or token expiry.
4. In the desktop app, open **Projects → Accounts → Facebook Pages**. **Reload from browser snapshot** reads the latest local copy. **Refresh Pages** in the extension fetches current posts from Meta. The snapshot carries the Page name, ID, timestamp and up to five post excerpts. After a browser restart an old snapshot can still be visible until the next sync.
5. Choose the Page by name and ID, enter a text post, and choose **Stage for approval**. Open the extension to review the destination and full text. **Skip** cancels the draft. **Approve & send** submits it to the official Page feed endpoint. Reload the desktop panel for delivery status. To test setup privately, stage a draft and skip it.

## Use with a local GPT client

For Codex CLI, from the repository root in PowerShell:

```powershell
$hqServer = (Resolve-Path .\mcp\workspacehq\server.mjs).Path
codex mcp add workspacehq -- node $hqServer
codex mcp list
```

A local MCP client can now use the existing tools. Ask it to list connected Facebook Pages and their recent posts (`hq_social_outbox` with `include_pages: true`). To stage, use `hq_social_post` with `platform: "facebook-page"`, the exact numeric Page ID as `target`, and the post `text`. The desktop resolves the Page name. The assistant can also inspect or cancel a staged action. The browser popup owns approval. The hosted ChatGPT mobile app has no connection to this local stdio server.

## Troubleshooting and extending

- If a Page verifies but posts do not load, check Page read permissions and refresh. A failed refresh keeps the last successful excerpts for that session and labels the failure.
- A lost connection after a publish request can leave it in **sending**. Check the actual Page before deciding to release the claim using the [existing recovery procedure](../browser-bridge/README.md#social-posts-approve-or-skip). The connector never resends an ambiguous delivery automatically.
- If the outbox stays busy after a process crash, close the desktop app and all local Workspace HQ MCP processes first. Remove the empty `data/social/.outbox-lock` directory, then restart. Ordinary contention clears as soon as its writer finishes.
- The reusable [provider](../browser-bridge/providers/facebook-pages.js) and the new files marked SPDX MIT use the [MIT license](../browser-bridge/providers/LICENSE). A provider implements account identity, reads and targeted publishing. Its browser binding resolves the chosen account at send time and registers a `prepare` adapter in `ACCOUNT_PROVIDERS`. Add a provider-specific input schema, authenticated metadata projection, permission checks and tests when introducing media or another network.
- The official adapter uses Graph v27.0 and sends only text posts. The existing browser-session adapters continue to have their own capabilities. Media publishing, scheduling, inbox replies and shop access are future additions.
