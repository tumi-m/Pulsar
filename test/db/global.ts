import { down, up } from "./stand";

export default async function () {
  await up();
  return down;
}
