"""Host-side reference for Boost CC/CV control; no hardware timing claims."""

from dataclasses import dataclass
from math import isfinite


@dataclass(frozen=True)
class ControlOutput:
    mode: str
    duty: float
    driver_disabled: bool
    output_disconnect: bool
    fault: str | None


class BoostController:
    """Deterministic 1 kHz supervisory loop with latched faults.

    The 100 kHz PWM carrier and ADC sampling must be implemented and validated
    on the target MCU. Gains are placeholders for model/bench tuning.
    """

    def __init__(self, voltage_target=12.0, current_limit=0.5,
                 duty_max=0.72, soft_start_seconds=0.1):
        if not all(isfinite(x) and x > 0 for x in
                   (voltage_target, current_limit, duty_max, soft_start_seconds)):
            raise ValueError('Control parameters must be finite and positive')
        if duty_max >= 0.9:
            raise ValueError('Duty limit must reserve off time')
        self.voltage_target = voltage_target
        self.current_limit = current_limit
        self.duty_max = duty_max
        self.soft_start_seconds = soft_start_seconds
        self.elapsed = 0.0
        self.cv_integral = 0.0
        self.cc_integral = duty_max
        self.fault = None
        self.output_enabled = False
        self.output_enable_elapsed = 0.0

    def reset(self):
        self.elapsed = 0.0
        self.cv_integral = 0.0
        self.cc_integral = self.duty_max
        self.fault = None
        self.output_enabled = False
        self.output_enable_elapsed = 0.0

    def step(self, voltage, current, input_voltage, dt,
             *, enable=True, hardware_ocp=False, efuse_fault=False):
        if not isfinite(dt) or not 0 < dt <= 0.01:
            raise ValueError('dt must be finite and in (0, 0.01] seconds')
        samples = (voltage, current, input_voltage)
        if not all(isfinite(x) and x >= 0 for x in samples):
            self.fault = 'INVALID_SAMPLE'
        elif hardware_ocp:
            self.fault = 'HARDWARE_OCP'
        elif voltage > self.voltage_target * 1.10:
            self.fault = 'OUTPUT_OVERVOLTAGE'
        elif current > self.current_limit * 1.5:
            self.fault = 'OUTPUT_OVERCURRENT'
        elif not 4.5 <= input_voltage <= 5.5:
            self.fault = 'INPUT_OUT_OF_RANGE'
        elif self.output_enabled and self.output_enable_elapsed >= 0.010 and efuse_fault:
            self.fault = 'EFUSE_FAULT'
        if self.fault:
            self.output_enabled = False
            return ControlOutput('FAULT', 0.0, True, True, self.fault)
        if not enable:
            self.reset()
            return ControlOutput('OFF', 0.0, True, True, None)

        self.elapsed += dt
        target = self.voltage_target * min(1.0, self.elapsed / self.soft_start_seconds)
        cv_error = target - voltage
        cc_error = self.current_limit - current
        cv_duty, self.cv_integral = self._pi(cv_error, self.cv_integral, 0.01, 0.4, dt)
        cc_duty, self.cc_integral = self._pi(cc_error, self.cc_integral, 0.3, 3.0, dt)
        duty = min(cv_duty, cc_duty)
        # Track the selected loop to avoid inactive-loop integral windup.
        if cv_duty <= cc_duty:
            self.cc_integral = min(self.cc_integral, duty)
        else:
            self.cv_integral = min(self.cv_integral, duty)
        mode = 'SOFT_START' if self.elapsed < self.soft_start_seconds else (
            'CC' if cc_duty < cv_duty else 'CV')
        # This command needs an independent rated switch in the actual schematic.
        # Latch the connection: a legitimate CC transition lowers output voltage.
        # FLT is asserted normally while the eFuse is shut down / starting.
        if self.output_enabled:
            self.output_enable_elapsed += dt
        elif voltage >= self.voltage_target * 0.95 and mode != 'SOFT_START':
            self.output_enabled = True
            self.output_enable_elapsed = 0.0
        elif self.elapsed > 0.500:
            self.fault = 'STARTUP_TIMEOUT'
            return ControlOutput('FAULT', 0.0, True, True, self.fault)
        return ControlOutput(mode, duty, False, not self.output_enabled, None)

    def _pi(self, error, integral, kp, ki, dt):
        raw = kp * error + integral
        duty = max(0.0, min(self.duty_max, raw))
        if (raw < self.duty_max or error < 0) and (raw > 0 or error > 0):
            integral = max(0.0, min(self.duty_max, integral + ki * error * dt))
        return duty, integral
