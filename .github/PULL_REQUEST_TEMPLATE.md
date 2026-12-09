## Summary
- Describe the change and which area it affects (Library, Inspector, Playground, Glyphs, Activation, or Settings).

## Verification
- [ ] `npm run typecheck`
- [ ] `npm run lint`
- [ ] `npm test`
- [ ] `cargo test --manifest-path src-tauri/Cargo.toml --lib`
- [ ] `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
