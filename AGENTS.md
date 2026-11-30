## Agent skills

### Issue tracker

For issues and specs in `shaadahmmed/mlwbd-dl`, read `docs/agents/issue-tracker.md`.

### Triage labels

Before triaging an issue, read the default label mapping in `docs/agents/triage-labels.md`.

### Domain docs

Before exploring the codebase, read `docs/agents/domain.md` for the single-context glossary and ADR layout.

## Development

Apply SOLID, KISS, DRY, YAGNI, separation of concerns, and modularity through these rules:

- Give each module a clear responsibility and a small interface. Keep parsing and request sequencing inside the module that owns the behavior.
- Share workflow logic across the Bun script and Chrome extension. Keep runtime-specific session handling, input, and output in their respective entry points or adapters.
- Use plain functions and reuse existing code where it fits. Add a seam when behavior varies across real callers or when tests need a substitute for external I/O.
- Test observable behavior through the same interface callers use. Keep changes scoped to the behavior required today.

Before changing download resolution or its Bun and Chrome entry points, read [the download resolution design](docs/design/download-resolution.md) for the module interface, request sequence, and acceptance checks.
