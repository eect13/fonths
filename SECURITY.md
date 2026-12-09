# Security Policy

## Supported Versions

Only the latest **Fonths 2.12.x** release receives security fixes and installer updates.

| Version | Supported |
| --- | --- |
| `2.12.x` | Yes |
| `< 2.12` | No |

## Security & Privacy Architecture

- **100% Local Library & No Telemetry**: Fonths does not require user accounts, cloud sign-in, or analytics telemetry. Font scanning, parsing, duplicate hashing, glyph inspection, and SuperSearch indexing happen locally on your machine.
- **Per-User Activation Without Admin Escalation**: Active fonts register through user-scoped `HKCU\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts` and isolated copies in `%LOCALAPPDATA%\Fonths\gdi-maps`, keeping `C:\Windows\Fonts` untouched.
- **Scoped Network Requests**: Outbound network calls occur only when fetching or verifying official Google Fonts / Fontsource assets or explicitly triggered catalog / release checks.
- **Clean Uninstallation & Data Preservation**: Uninstalling Fonths removes staged `%LOCALAPPDATA%\Fonths\gdi-maps` files, temporary `HKCU` session keys, and startup tasks while preserving your font files in `Documents\Fonths`.

## Reporting a Vulnerability

If you discover a security issue (such as unsafe path handling, command injection, or unintended registry/filesystem modification):

1. **Please do not open a public issue with exploit details.**
2. Contact the maintainer privately via GitHub Security Advisories at <https://github.com/eect13/fonths/security/advisories/new> with:
   - Affected Fonths version and Windows build
   - Reproduction steps or proof-of-concept
   - Expected vs. observed behavior
3. Expect an initial acknowledgment within 72 hours and a coordinated fix before public disclosure.
