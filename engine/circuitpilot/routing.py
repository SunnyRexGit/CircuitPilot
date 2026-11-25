"""Stable backend boundary for future DSN/SES router integrations.

All physical values are mm. Backends must return proposals and explicit coverage,
never manufacture a passed DRC result. EDA mutation belongs to the Connector.
"""
from dataclasses import dataclass
from typing import Protocol
from .layout import route_grid


@dataclass(frozen=True)
class RoutingProblem:
    net: str
    start_cell: tuple[int, int]
    end_cell: tuple[int, int]
    width_cells: int
    height_cells: int
    obstacle_rects_mm: list[tuple[float, float, float, float]]
    grid_mm: float
    trace_width_mm: float
    clearance_mm: float
    layer: int = 1


class RoutingBackend(Protocol):
    def route(self, problem: RoutingProblem) -> dict:
        """Return a bounded proposal or an explicit failure without editing EDA."""
        ...


class GridRoutingBackend:
    def route(self, problem: RoutingProblem) -> dict:
        if not problem.net or problem.layer not in (1, 2):
            raise ValueError('A known net and copper layer 1 or 2 are required')
        result = route_grid(problem.start_cell, problem.end_cell, problem.width_cells,
                            problem.height_cells, problem.obstacle_rects_mm, problem.grid_mm,
                            problem.trace_width_mm, problem.clearance_mm)
        return {**result, 'net': problem.net, 'layer': problem.layer,
                'backend': 'circuitpilot-grid', 'coverage': 'single net pair, rectangular board, axis-aligned obstacles; no via or pad-exit synthesis'}
