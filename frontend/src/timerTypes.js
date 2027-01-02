import { tutorial as Timer } from "@rr1.us/timer_protobuf";

export const TIMER_TYPES = [
    { value: Timer.SensorLogic.LanePhotoEyes, label: "PhotoEye" },
    { value: Timer.SensorLogic.RampPhotoEyes, label: "Starter 1 PhotoEye" },
    {
        value: Timer.SensorLogic.OpposedStarterReeds,
        label: "Starter Opposed Switches",
    },
];
export function timerTypeLabel(sensorLogic) {
    return TIMER_TYPES.find(({ value }) => value === sensorLogic)?.label || "";
}
