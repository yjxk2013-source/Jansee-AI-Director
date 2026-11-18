# Architecture decisions

## 2026-11-18 — Capability-driven director boundary

The director prompt may receive only runtime engine capabilities and healthy
provider candidates. Persona pools, variant pools, and scene-specific anchor
compatibility are legacy metadata, not execution gates. The API may retain
legacy fields temporarily for persisted jobs and renderer compatibility, but
must not reject or overwrite an LLM plan because it does not match those pools.

The public director contract accepts the capability-driven `director_concept`
and `storyboards` shape. A boundary normalizer maps it to the existing worker
shape until the renderer contract is migrated; normalization is structural
only and preserves director-authored copy, timing, motion, transition and
layout decisions.
