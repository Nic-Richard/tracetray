import { pagePath } from "@tracetray/shared";

export function nameInGroup(group: string, path: string): string {
  const pattern = pagePath(group).split("/");
  const varies = pattern.findIndex(part => part.startsWith(":"));
  return (varies < 0 ? "" : path.split("/").slice(varies).join("/")) || path;
}
