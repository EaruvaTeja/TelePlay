/** Colour and label for the live-devices count (the chip was removed in U3.5.8; the mapping is kept and tested). */
export interface LiveDevicesPresentation {
  color: string;
  desktopText: string;
  phoneText: string;
}

export function getLiveDevicesPresentation(
  active: number,
  limit: number,
): LiveDevicesPresentation {
  const color =
    active >= 3
      ? "#f43f5e"
      : active === 2
        ? "#fbbf24"
        : active === 1
          ? "#34d399"
          : "#9ca3af";

  return {
    color,
    desktopText: `${active} watching`,
    phoneText: `${active}/${limit}`,
  };
}
