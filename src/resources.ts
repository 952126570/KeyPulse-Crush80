import profiles from "../definitions/devices.json";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const origin = "crush80://index.html";
export const deviceIds = new Set(
  profiles.map((p) => parseInt(p.vendorId + p.productId, 16)),
);
export function resourceURL(url: string, root: string, fonts: string) {
  const u = new URL(url);
  if (
    u.protocol !== "crush80:" ||
    u.host !== "index.html" ||
    u.username ||
    u.password
  )
    return;
  const file = u.pathname.slice(1) || "index.html";
  if (
    !file
      .split("/")
      .every(
        (part) =>
          /^[a-zA-Z0-9_@-][a-zA-Z0-9_@.-]*$/.test(part) && !part.endsWith("."),
      )
  )
    return;
  if (file.startsWith("desktop-fonts/"))
    return pathToFileURL(path.join(fonts, file.slice(14))).href;
  if (
    file.startsWith("definitions/") &&
    ![
      "hash",
      "keyboard_names",
      "supported_kbs",
      ...[...deviceIds].map((id) => "v3/" + id),
    ].some((key) => file === `definitions/${key}.json`)
  )
    return;
  return pathToFileURL(path.join(root, file)).href;
}
