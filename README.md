# Download It #

Download file from URL to local folder

## Usage ##

1. Click Right Button in Explorer (empty area or folder)

<img src="./assets/capture_contextmenuitem.png" alt="context menu item" />

2. Enter Url

<img src="./assets/capture_input_url.png" alt="input url" />

3. Destination Path (Local Path)

<img src="./assets/capture_input_destpath.png" alt="input dest path" />

## Download safeguards

Downloads stream to a private temporary file with a 512 MiB limit on received
(decompressed) bytes and a five-minute transfer timeout. Use the notification to
cancel. Failed transfers leave existing files untouched. After transfer, saving
uses bounded buffers; a local disk failure during this final write can leave a
partial destination. The final local write is not cancellable.

Only HTTP(S) URLs without embedded usernames or passwords are accepted. URLs
are not remembered or logged; previously remembered URLs are removed on
activation. Query strings and fragments are excluded from suggested filenames.

Overwrites require confirmation. Symbolic links, hard links and changed overwrite
targets are rejected. New files are created exclusively to prevent overwriting a
file that appears during download.

## Development

Use Node.js 24 or later for the development tools.

- `npm ci`
- `npm test` (compile, lint, security regression tests and VS Code integration tests)
- `npm audit`

Mocha's `glob` and `minimatch` dependencies are overridden to patched versions;
keep these overrides until upstream adopts the security fixes.
