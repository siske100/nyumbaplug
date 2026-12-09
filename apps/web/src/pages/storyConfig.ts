/**
 * Photographs for the story pages. Add the files to apps/web/public/story/ with these names (JPEG, about 1600px wide, under 300 KB each).
 * Use only photos you took or have written permission to use, and where a person is recognisable, their consent to appear on the site.
 * Until a file exists the slot shows a plain tonal block with the caption, so the page still reads properly.
 */
export const TENANT_PHOTOS = [
  { src: "/story/tenant-keys.jpg", alt: "A tenant receiving the keys to a new home", caption: "Keys in hand" },
  { src: "/story/tenant-phone.jpg", alt: "A tenant paying rent from a phone at home", caption: "Rent paid from the phone" },
  { src: "/story/tenant-home.jpg", alt: "A tenant relaxing at home with family", caption: "Home, with the paperwork done" },
] as const;

/**
 * Distinct illustrative photographs for the About page, licensed from Unsplash.
 * Keep each image unique; do not reuse listing or other page photos here.
 */
export const ABOUT_PHOTOS = {
  hero: { src: "/about/hero-house.jpg", alt: "A modern detached home", caption: "Illustrative photo: a place to call home" },
  hunters: { src: "/about/house-hunters.jpg", alt: "Two people discussing details together at a laptop", caption: "Illustrative photo: ask questions before choosing a home" },
  landlords: { src: "/about/landlord.jpg", alt: "A small group working through details together", caption: "Illustrative photo: keep property details organized" },
  tenants: { src: "/about/tenant.jpg", alt: "People sharing a conversation around a laptop", caption: "Illustrative photo: keep a clear record for everyone" },
  gallery: [
    { src: "/about/people-1.jpg", alt: "People collaborating around a laptop", caption: "Illustrative photo: sharing information" },
    { src: "/about/house-2.jpg", alt: "A bright, modern home interior", caption: "Illustrative photo: a welcoming space" },
    { src: "/about/people-2.jpg", alt: "A group talking together around a table", caption: "Illustrative photo: better conversations" },
    { src: "/about/house-3.jpg", alt: "A modern home with a garden", caption: "Illustrative photo: room for a new beginning" },
  ],
} as const;
