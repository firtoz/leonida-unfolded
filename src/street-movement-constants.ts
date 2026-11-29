export const streetWalkingSpeeds = { minimum: 0.01, standard: 5.2, maximum: 12 } as const;
export const streetFlightSpeeds = { minimum: 0.01, standard: 18, maximum: 2_000 } as const;
export const streetRunSpeedMultiplier = 9.5 / streetWalkingSpeeds.standard;
export const streetSpeedWheelMultiplier = 1.25;
