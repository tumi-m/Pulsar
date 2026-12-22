/**
 * What a page shows while a server is asked for it: one record, turning. It
 * fades in late, so a page that comes quickly never shows it at all.
 *
 * It belongs to the routes that wait (a record's page, Samples), never to the
 * whole app: a shell over the home page was painted first and the real page,
 * already in the same response, only once its last byte had arrived.
 */
export function Adrift({ label }: { label: string }) {
  return (
    <div className="adrift" role="status" aria-label={label}>
      <span className="adrift-disc" aria-hidden />
    </div>
  );
}
