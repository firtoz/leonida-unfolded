export function isVehicleTexturePack(path: string) {
  return path.startsWith("data/ttdb/vehicles/");
}

export function isStreetTexturePack(path: string) {
  return (
    path.startsWith("data/ttdb/maps/") ||
    path.startsWith("data/ttdb/props/") ||
    path.startsWith("data/ttdb/interiors/") ||
    isVehicleTexturePack(path)
  );
}
