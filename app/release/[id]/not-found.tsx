import Form from "next/form";
import { Search } from "lucide-react";
import { NoticePlate } from "@/components/NoticePlate";

/** A link to a record that isn't there. They came for a record, so it asks which. */
export default function NoRecord() {
  return (
    <NoticePlate title="Gone from the shelf" text="That link was to a record the shop doesn’t have out any more. Look for it by name and it should still turn up.">
      <Form action="/" className="flex w-full max-w-[460px] items-center gap-2">
        <label className="search-well !h-12 !flex-1">
          <Search size={17} strokeWidth={2.4} className="flex-shrink-0 text-ink/70" aria-hidden />
          <input
            type="search"
            name="q"
            required
            autoComplete="off"
            placeholder="Artist or album"
            aria-label="Look for the record by artist or album"
            enterKeyHint="search"
            className="h-full min-w-0 flex-1 bg-transparent text-[16px] font-medium text-ink outline-none placeholder:text-ink/60"
          />
        </label>
        <button type="submit" className="play-key press-key flex h-12 flex-shrink-0 items-center px-5">
          <span className="key-legend text-[14px]">Find it</span>
        </button>
      </Form>
    </NoticePlate>
  );
}
