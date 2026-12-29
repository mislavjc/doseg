import { z } from "zod"

export const NominatimAddress = z.object({
  road: z.string().optional(),
  house_number: z.string().optional(),
  city_district: z.string().optional(),
  city: z.string().optional(),
  town: z.string().optional(),
  village: z.string().optional(),
})

type Address = z.infer<typeof NominatimAddress>

/** "Ilica 5", or null away from any street. */
const streetOf = ({ road, house_number: number }: Address) =>
  road ? (number ? `${road} ${number}` : road) : null

/** The settlement: "Zagreb". Nominatim puts the administrative "Grad Zagreb"
 *  or "Općina Brckovljani" in the other fields. */
export const townOf = (a: Address) =>
  a.city_district ??
  (a.city ?? a.town ?? a.village)?.replace(/^(?:Grad|Općina) /u, "") ??
  null

/** Name, street and town, without the councils, postcode and country that
 *  Nominatim's display_name lists. */
export const shortLabel = (name: string | null | undefined, a: Address) =>
  [...new Set([name?.replace(/^Gradska četvrt /u, ""), streetOf(a), townOf(a)])]
    .filter(Boolean)
    .join(", ")
