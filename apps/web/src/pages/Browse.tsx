import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ToLet } from "@/components/motion/Doodles";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { COUNTIES, HOUSE_TYPES, type County, type HouseType } from "@/data/counties";
import { useListings } from "@/features/houses/useListings";
import { formatKes } from "@/lib/format";
import { cn } from "@/lib/cn";

const QUICK_TYPES: HouseType[] = ["Bedsitter", "1 Bedroom", "2 Bedroom", "3 Bedroom"];
const PRICE_RANGE_STEP = 5_000;
const PER_PAGE = 6;                                    // six houses on every page, on every device

function priceRanges(maxRent: number) {
  const lastRangeEnd = Math.max(45_000, Math.ceil(maxRent / PRICE_RANGE_STEP) * PRICE_RANGE_STEP + PRICE_RANGE_STEP);
  const ranges = [{ label: "Any price", value: "", minRent: undefined as number | undefined, maxRent: undefined as number | undefined }];
  for (let index = 0; index <= lastRangeEnd / PRICE_RANGE_STEP; index++) {
    const minRent = index === 0 ? 0 : index * PRICE_RANGE_STEP + 1;
    const maxRent = (index + 1) * PRICE_RANGE_STEP;
    ranges.push({
      label: `KES ${minRent.toLocaleString("en-KE")}–${maxRent.toLocaleString("en-KE")}`,
      value: `${minRent}-${maxRent}`,
      minRent,
      maxRent,
    });
  }
  return ranges;
}

export default function Browse() {
  const [county, setCounty] = useState<County | "">("");
  const [type, setType] = useState<HouseType | "">("");
  const [priceRange, setPriceRange] = useState("");
  const [sort, setSort] = useState<"low" | "high">("low");
  const [page, setPage] = useState(1);
  const { data: allListings } = useListings({});
  const highestRent = (allListings ?? []).reduce((max, listing) => Math.max(max, listing.rent), 0);
  const ranges = useMemo(() => priceRanges(highestRent), [highestRent]);
  const filters = useMemo(() => {
    const range = ranges.find((item) => item.value === priceRange);
    return {
      ...(county ? { county } : {}),
      ...(type ? { type } : {}),
      ...(range?.minRent !== undefined ? { minRent: range.minRent } : {}),
      ...(range?.maxRent !== undefined ? { maxRent: range.maxRent } : {}),
    };
  }, [county, type, priceRange, ranges]);
  const { data, isPending, isError, refetch, isPlaceholderData } = useListings(filters);
  const sorted = useMemo(() => [...(data ?? [])].sort((a, b) => sort === "low" ? a.rent - b.rent : b.rent - a.rent), [data, sort]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / PER_PAGE));
  const current = Math.min(page, pageCount);
  const visible = sorted.slice((current - 1) * PER_PAGE, current * PER_PAGE);
  useEffect(() => { setPage(1); }, [county, type, priceRange, sort]);
  const goTo = (next: number) => { setPage(next); document.getElementById("listing-results")?.scrollIntoView({ behavior: "smooth", block: "start" }); };

  const scrollToListings = () => document.getElementById("properties")?.scrollIntoView({ behavior: "smooth" });

  return (
    <div className="public-page -mx-3 -mt-4 grid grid-cols-[minmax(0,1fr)] gap-0 sm:-mx-6">
      <section
        className="relative isolate flex min-h-[28rem] flex-col justify-between overflow-hidden bg-slate-950 px-4 pb-32 pt-8 text-white lg:min-h-[22rem] lg:px-8 lg:pb-4 lg:pt-10"
        style={{
          backgroundImage: "linear-gradient(90deg, rgb(9 39 29 / 0.94) 0%, rgb(10 64 44 / 0.72) 48%, rgb(9 39 29 / 0.16) 100%), linear-gradient(0deg, rgb(11 39 29 / 0.7), transparent 65%), url('/apartment-building.jpg')",
          backgroundPosition: "center, center, center 56%",
          backgroundSize: "cover",
        }}
      >
        <div className="mx-auto w-full max-w-[1440px]">
          <p className="inline-flex items-center rounded-full bg-white px-3 py-1.5 text-sm font-semibold text-black shadow-sm">HousePlug Kenya</p>
          <h1 className="mt-3 max-w-[8em] font-display text-5xl font-bold leading-[1.02] lg:max-w-2xl">
            Find a house to rent in <span className="text-emerald-300">Kenya</span>
          </h1>
          <p className="mt-3 max-w-sm text-base leading-6 text-white/90 lg:max-w-xl">
            Browse houses from landlords we have checked, then ask to view the ones you like. You do not need an account to send a viewing request.
          </p>
          <p className="mt-4 text-sm font-semibold text-white/90">Our team checks each landlord before their houses go live.</p>
        </div>

        <div className="absolute inset-x-3 bottom-7 z-10 mx-auto grid w-auto max-w-[1440px] grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-0 rounded-2xl bg-white p-2 text-slate-900 shadow-xl lg:relative lg:inset-auto lg:mt-8 lg:w-full lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end lg:p-2">
          <label className="grid min-w-0 gap-1 border-r border-slate-200 px-2 py-1 text-[11px] font-bold lg:px-4 lg:text-xs">
            Location
            <select value={county} onChange={(event) => setCounty(event.target.value as County | "")} className="w-full truncate bg-white text-xs font-medium text-slate-700 outline-none lg:text-sm">
              <option value="">Any County</option>
              {COUNTIES.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label className="grid min-w-0 gap-1 px-2 py-1 text-[11px] font-bold lg:border-l lg:border-slate-200 lg:px-4 lg:text-xs">
            Property type
            <select value={type} onChange={(event) => setType(event.target.value as HouseType | "")} className="w-full truncate bg-white text-xs font-medium text-slate-700 outline-none lg:text-sm">
              <option value="">Any Type</option>
              {HOUSE_TYPES.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label className="hidden gap-1 border-slate-200 px-2 py-1 text-xs font-bold lg:grid lg:border-l lg:px-4">
            Price range
            <select value={priceRange} onChange={(event) => setPriceRange(event.target.value)} className="w-full bg-white text-sm font-medium text-slate-700 outline-none">
              {ranges.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <Button type="button" onClick={scrollToListings} className="h-11 min-w-11 bg-emerald-600 px-3 text-white hover:bg-emerald-500 lg:px-4">
            <span className="lg:hidden">Search</span><span className="hidden lg:inline">Search properties</span>
          </Button>
        </div>
        <p className="absolute bottom-1 right-3 z-10 text-right text-[9px] text-white/75 lg:right-6">
          Illustrative photo: <a href="https://commons.wikimedia.org/wiki/File:Kengen_RBS_Gardens_-_Serviced_Apartments_-_panoramio.jpg" target="_blank" rel="noreferrer" className="underline">Chetan Mahajan, CC BY 3.0</a>
        </p>
      </section>

      <section id="properties" className="scroll-mt-20 bg-white px-3 py-6 lg:bg-slate-50 lg:px-6 lg:py-8">
        <div className="mx-auto max-w-[1440px]">
          <h2 className="mb-3 font-sans text-2xl font-extrabold text-slate-900 lg:hidden">Browse by Property Type</h2>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex max-w-full flex-wrap gap-1.5" role="group" aria-label="Filter by property type">
              <button onClick={() => setType("")} className={cn("rounded-full border px-4 py-2 text-sm font-semibold", type === "" ? "border-emerald-700 bg-emerald-600 text-white" : "border-slate-200 bg-slate-50 text-slate-600 hover:border-emerald-200 lg:bg-white")}>All properties</button>
              {QUICK_TYPES.map((item) => (
                <button key={item} onClick={() => setType(item)} className={cn("rounded-full border px-4 py-2 text-sm font-semibold", type === item ? "border-emerald-700 bg-emerald-600 text-white" : "border-slate-200 bg-slate-50 text-slate-600 hover:border-emerald-200 lg:bg-white")}>{item === "2 Bedroom" || item === "3 Bedroom" ? `${item}s` : item}</button>
              ))}
              <label className="sr-only" htmlFor="more-types">More property types</label>
              <select id="more-types" value={type && !QUICK_TYPES.includes(type) ? type : ""} onChange={(event) => setType(event.target.value as HouseType | "")} className="rounded-full border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-600 lg:bg-white">
                <option value="">More</option>
                {HOUSE_TYPES.filter((item) => !QUICK_TYPES.includes(item)).map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </div>
            <div className="flex w-full items-center gap-2 lg:hidden">
              <label htmlFor="mobile-price-range" className="shrink-0 text-xs font-semibold text-slate-600">Rent range</label>
              <select id="mobile-price-range" value={priceRange} onChange={(event) => setPriceRange(event.target.value)} className="min-w-0 rounded-full border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">
                {ranges.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="sort-properties" className="text-xs font-semibold text-slate-500">Sort by:</label>
              <select id="sort-properties" value={sort} onChange={(event) => setSort(event.target.value as "low" | "high")} className="rounded-full border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700">
                <option value="low">Price: low to high</option>
                <option value="high">Price: high to low</option>
              </select>
            </div>
          </div>

          <div id="listing-results" className="mt-7 scroll-mt-24" aria-live="polite" aria-busy={isPending || isPlaceholderData}>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-2xl font-bold text-slate-900">Featured Properties</h2>
            </div>
            {isError ? (
              <Panel className="bg-white p-8 text-center text-slate-700">
                <p className="text-lg font-bold">We could not load houses.</p>
                <p className="mt-1 text-slate-500">Check your connection and try again.</p>
                <Button className="mt-5" onClick={() => void refetch()}>Try again</Button>
              </Panel>
            ) : isPending ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton h-24 rounded-lg sm:h-48" />)}</div>
            ) : sorted.length === 0 ? (
              <Panel className="bg-white p-4"><ToLet title="No vacant houses match yet" note="Try another county, price range or house type." /></Panel>
            ) : (
              <>
                <p className="mb-3 text-sm text-slate-500">{sorted.length} {sorted.length === 1 ? "property" : "properties"} available · page {current} of {pageCount}</p>
                <ul className={cn("grid grid-cols-1 gap-3 transition-opacity sm:grid-cols-2 lg:grid-cols-3", isPlaceholderData && "opacity-60")}>
                  {visible.map((house) => (
                    <li key={house.id} className="min-w-0">
                      <Link to={`/house/${house.id}`} className="group block h-full rounded-lg focus-visible:outline-offset-4">
                        <article className="grid h-full grid-cols-[6.5rem_minmax(0,1fr)] overflow-hidden rounded-lg border border-slate-200 bg-white transition hover:border-emerald-300 sm:grid-cols-1">
                          <div className="relative overflow-hidden bg-slate-200 sm:h-32">
                            <img src={house.coverPhoto ?? "/apartment-building.jpg"} alt={house.title} loading="lazy" className="size-full object-cover transition-transform duration-500 group-hover:scale-[1.04]" />
                            <span className="absolute left-1.5 top-1.5 rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white">{house.vacant} vacant</span>
                          </div>
                          <div className="grid min-w-0 content-center gap-1 p-2.5">
                            <h2 className="truncate font-sans text-sm font-extrabold text-slate-900">{house.title}</h2>
                            <p className="truncate text-xs text-slate-500">{house.town}, {house.county}</p>
                            <p className="text-sm font-bold text-emerald-700">{formatKes(house.rent)} <span className="text-[11px] font-medium text-slate-500">/ month</span></p>
                            <p className="truncate text-[11px] text-slate-600">{house.type} · {house.photoCount} photos</p>
                          </div>
                        </article>
                      </Link>
                    </li>
                  ))}
                </ul>
                {pageCount > 1 && (
                  <nav aria-label="Pages of houses" className="mt-5 flex flex-wrap items-center justify-center gap-1.5">
                    <button type="button" disabled={current === 1} onClick={() => goTo(current - 1)} className="rounded-full border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700 disabled:opacity-40">Previous</button>
                    {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
                      <button key={n} type="button" aria-current={n === current ? "page" : undefined} onClick={() => goTo(n)} className={cn("min-w-9 rounded-full border px-3 py-1.5 text-sm font-semibold", n === current ? "border-emerald-700 bg-emerald-600 text-white" : "border-slate-200 text-slate-700 hover:border-emerald-300")}>{n}</button>
                    ))}
                    <button type="button" disabled={current === pageCount} onClick={() => goTo(current + 1)} className="rounded-full border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700 disabled:opacity-40">Next</button>
                  </nav>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
