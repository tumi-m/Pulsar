import { down, key, up, URL_ } from "./stand";

export default async function () {
  await up();
  // The tests hold the app to a tenth of its deadlines. A database that has just
  // been started opens its connections in more than that, which is no news.
  const headers = { apikey: key("service_role"), authorization: `Bearer ${key("service_role")}` };
  await Promise.all(Array.from({ length: 20 }, () => fetch(`${URL_}/rest/v1/releases?limit=1`, { headers }).then((r) => r.text())));
  return down;
}
