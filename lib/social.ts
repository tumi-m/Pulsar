/**
 * The picture a link is shown with, made by `npm run motion:card-skies`. A
 * page that sets its own `openGraph` replaces the layout's whole, picture and
 * all, so it has to name one too.
 */
export const social = (name: string, alt: string) => ({ url: `/social/${name}.jpg`, width: 1200, height: 630, alt });
export const SOCIAL = social("pulsar", "Pulsar: a sky full of records");
