---
name: circuitpilot
description: Design and inspect circuits using CircuitPilot MCP tools and EasyEDA Pro official API with physical readback and deterministic calculations.
---

# CircuitPilot

Act as the host LLM task orchestrator. Start from the user's requirements, call `plan_board_workflow`, inspect `list_board_skills`, and load the chosen instructions with `load_board_skill`. Follow the planning → electrical → EDA → review handoffs in the task graph. Carry actual artifacts and evidence between them, and revise the relevant upstream task on failure. Skill text loading is not execution. The existing simple-board generator is an optional EDA execution path, not the planner or the entire agent.

Use this project's typed tools with the active CircuitPilot connection. Consult an available host specialist skill where appropriate, but do not launch a second competing EDA connector or use arbitrary JavaScript execution.

For a host-designed circuit outside the three passive templates, retain a complete explicit physical-pin graph, real device bindings and observed pin directions. `connect_pin_to_net` creates a reviewed short named stub/port; verify the full exported graph afterwards. `auto_route_pcb` is a native two-layer route executor for an observed empty copper candidate. Check actual pads, lines and vias using `verify_pcb_geometry`, native DRC and persistence. Its routed-net count alone is not acceptance. A first save can clean up tiny native route segments: preserve that mismatch, inspect and independently verify the new actual candidate, then require a new stable save/reload checkpoint; do not relabel the failed checkpoint or relax geometry comparisons.

For a supported simple whole board, call `auto_design_simple_board` with explicit input and stable operationId. `apply=false` verifies the current exact MPN/value bindings. `apply=true` creates a separate board and draws it. Desktop 4.1.78 needs its native import dialog: `awaiting-native-import` is a checkpoint, not success. When the user has explicitly authorized native import UI handling, the host agent uses its documented computer-use tool to apply only this target board's observed dialog, reads the real component inventory through CircuitPilot, and submits the returned `continuation`. Otherwise request the missing specific authorization or let the user apply it. Never claim a headless MCP call alone completes the desktop dialog. The remaining layout/routing/check/export sequence is typed API work. Final status requires native DRC, full physical graph and save/reload evidence; do not disable a netlist consistency rule.

For every natural-language request, first interpret the full requirements and call `plan_board_workflow`. Use `plan_from_description` only after selecting a supported LED/divider/RC implementation. Unsupported or ambiguous text must not be forced into a template. The host model can plan other circuits using explicit structured physical-pin graphs and the underlying tools; use `verify_circuit_graph` for complete readback comparison. Never invent a library identity, rating, footprint or pin map.

`draw_circuit_from_description` draws only into an observed empty single-page schematic with reviewed `bindings`; it recomputes the plan, checks physical pins, native netlist/DRC and save/reload. A failed job preserves its journal: reconcile actual state before correction. `route_pcb_from_description` defaults to planning; apply only to a placed, real-pad, empty-routing rectangular two-layer board. Require complete empty fill/pour/poured/region/object inventories, independent actual-copper checks, native DRC and save/reload. Old connectors or unsupported geometry block dependent writes. Neither high-level action creates a project or bypasses a native import dialog.

Generated demo previews use illustrative footprint geometry and must remain labeled offline candidates. Only actual EDA write/readback/DRC/persistence evidence establishes live verification. Do not label the new workflows as live-tested solely because mocks or fixture geometry passed.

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
