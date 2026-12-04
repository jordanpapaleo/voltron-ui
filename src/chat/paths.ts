/** The last part of a path ("/a/b/" → "b"). */
export function basename(path: string) {
  return path.split("/").filter(Boolean).pop() ?? path;
}
