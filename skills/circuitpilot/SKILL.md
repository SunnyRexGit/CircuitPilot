---
name: circuitpilot
description: Design and inspect circuits using CircuitPilot MCP tools and EasyEDA Pro official API with physical readback and deterministic calculations.
---

# CircuitPilot

Use this project's tools, not another easyeda CLI or arbitrary JavaScript execution.

1. Capture requirements. Mark parameters explicit, derived with basis, or unresolved in DesignSpec.
2. Calculate using Python and sourced, condition-specific ratings. LED audit profiles cover only their exact reviewed identities; do not apply them to arbitrary inventory.
3. Read current project/document and components. Search real devices, verify manufacturer/supplier identities and symbol/footprint mapping.
4. Every write needs a stable operationId and observed expectedDocumentUuid. Read fresh physical pin numbers and coordinates before wiring. Schematic units are EDA raw; PCB units mil; planning uses mm.
5. Read native Protel2 netlist, compare the complete intended physical-pin graph, then run native schematic checks. Success responses do not establish correct connectivity.
6. Import into an existing PCB, reconcile actual footprints/pads/nets, then plan placement/routing with actual geometry, clearance and edge constraints. A proposed route is not executed copper.
7. Require native PCB DRC and independent applicable geometry checks. Save, reload and compare fresh snapshots. Snapshot scope does not cover every primitive or prove hardware performance.
8. Export actual files and report checks, conditions, limitations and unresolved requirements separately.

On OUTCOME_UNKNOWN, read actual state before deciding any corrective write; never blindly replay writes or change IDs to bypass the journal. Deletion requires exact primitive confirmation. Wrong document, missing identity or unsupported APIs stop dependent mutations; continue independent calculation.

Protel2 is the verified default. Sheet-size metadata may remain stale after actual dimensions change in 4.1.78; inspect geometry and native checks. PCB import may need the user to apply the native change dialog.

Read ../../README.md and ../../STATUS.md for installation and scope. Preserve repository-relative paths if installing the skill elsewhere.
