import type { Country } from "./types"

type Row = readonly [code: string, numeric: string, name: string]

const europe: Row[] = [
  ["AL", "008", "Albania"], ["AD", "020", "Andorra"], ["AT", "040", "Austria"], ["BY", "112", "Belarus"],
  ["BE", "056", "Belgium"], ["BA", "070", "Bosnia and Herzegovina"], ["BG", "100", "Bulgaria"],
  ["HR", "191", "Croatia"], ["CZ", "203", "Czechia"], ["DK", "208", "Denmark"], ["EE", "233", "Estonia"],
  ["FI", "246", "Finland"], ["FR", "250", "France"], ["DE", "276", "Germany"], ["GR", "300", "Greece"],
  ["HU", "348", "Hungary"], ["IS", "352", "Iceland"], ["IE", "372", "Ireland"], ["IT", "380", "Italy"],
  ["LV", "428", "Latvia"], ["LI", "438", "Liechtenstein"], ["LT", "440", "Lithuania"],
  ["LU", "442", "Luxembourg"], ["MT", "470", "Malta"], ["MD", "498", "Moldova"], ["MC", "492", "Monaco"],
  ["ME", "499", "Montenegro"], ["NL", "528", "Netherlands"], ["MK", "807", "North Macedonia"],
  ["NO", "578", "Norway"], ["PL", "616", "Poland"], ["PT", "620", "Portugal"], ["RO", "642", "Romania"],
  ["RU", "643", "Russia"], ["SM", "674", "San Marino"], ["RS", "688", "Serbia"], ["SK", "703", "Slovakia"],
  ["SI", "705", "Slovenia"], ["ES", "724", "Spain"], ["SE", "752", "Sweden"], ["CH", "756", "Switzerland"],
  ["UA", "804", "Ukraine"], ["GB", "826", "United Kingdom"], ["VA", "336", "Vatican City"],
]

const asia: Row[] = [
  ["AF", "004", "Afghanistan"], ["AM", "051", "Armenia"], ["AZ", "031", "Azerbaijan"], ["BH", "048", "Bahrain"],
  ["BD", "050", "Bangladesh"], ["BT", "064", "Bhutan"], ["BN", "096", "Brunei"], ["KH", "116", "Cambodia"],
  ["CN", "156", "China"], ["CY", "196", "Cyprus"], ["GE", "268", "Georgia"], ["IN", "356", "India"],
  ["ID", "360", "Indonesia"], ["IR", "364", "Iran"], ["IQ", "368", "Iraq"], ["IL", "376", "Israel"],
  ["JP", "392", "Japan"], ["JO", "400", "Jordan"], ["KZ", "398", "Kazakhstan"], ["KW", "414", "Kuwait"],
  ["KG", "417", "Kyrgyzstan"], ["LA", "418", "Laos"], ["LB", "422", "Lebanon"], ["MY", "458", "Malaysia"],
  ["MV", "462", "Maldives"], ["MN", "496", "Mongolia"], ["MM", "104", "Myanmar"], ["NP", "524", "Nepal"],
  ["KP", "408", "North Korea"], ["OM", "512", "Oman"], ["PK", "586", "Pakistan"], ["PS", "275", "Palestine"],
  ["PH", "608", "Philippines"], ["QA", "634", "Qatar"], ["SA", "682", "Saudi Arabia"],
  ["SG", "702", "Singapore"], ["KR", "410", "South Korea"], ["LK", "144", "Sri Lanka"], ["SY", "760", "Syria"],
  ["TJ", "762", "Tajikistan"], ["TH", "764", "Thailand"], ["TL", "626", "Timor-Leste"], ["TR", "792", "Türkiye"],
  ["TM", "795", "Turkmenistan"], ["AE", "784", "United Arab Emirates"], ["UZ", "860", "Uzbekistan"],
  ["VN", "704", "Vietnam"], ["YE", "887", "Yemen"],
]

const africa: Row[] = [
  ["DZ", "012", "Algeria"], ["AO", "024", "Angola"], ["BJ", "204", "Benin"], ["BW", "072", "Botswana"],
  ["BF", "854", "Burkina Faso"], ["BI", "108", "Burundi"], ["CV", "132", "Cabo Verde"], ["CM", "120", "Cameroon"],
  ["CF", "140", "Central African Republic"], ["TD", "148", "Chad"], ["KM", "174", "Comoros"],
  ["CG", "178", "Congo"], ["CD", "180", "DR Congo"], ["CI", "384", "Côte d’Ivoire"], ["DJ", "262", "Djibouti"],
  ["EG", "818", "Egypt"], ["GQ", "226", "Equatorial Guinea"], ["ER", "232", "Eritrea"], ["SZ", "748", "Eswatini"],
  ["ET", "231", "Ethiopia"], ["GA", "266", "Gabon"], ["GM", "270", "Gambia"], ["GH", "288", "Ghana"],
  ["GN", "324", "Guinea"], ["GW", "624", "Guinea-Bissau"], ["KE", "404", "Kenya"], ["LS", "426", "Lesotho"],
  ["LR", "430", "Liberia"], ["LY", "434", "Libya"], ["MG", "450", "Madagascar"], ["MW", "454", "Malawi"],
  ["ML", "466", "Mali"], ["MR", "478", "Mauritania"], ["MU", "480", "Mauritius"], ["MA", "504", "Morocco"],
  ["MZ", "508", "Mozambique"], ["NA", "516", "Namibia"], ["NE", "562", "Niger"], ["NG", "566", "Nigeria"],
  ["RW", "646", "Rwanda"], ["ST", "678", "São Tomé and Príncipe"], ["SN", "686", "Senegal"],
  ["SC", "690", "Seychelles"], ["SL", "694", "Sierra Leone"], ["SO", "706", "Somalia"],
  ["ZA", "710", "South Africa"], ["SS", "728", "South Sudan"], ["SD", "729", "Sudan"], ["TZ", "834", "Tanzania"],
  ["TG", "768", "Togo"], ["TN", "788", "Tunisia"], ["UG", "800", "Uganda"], ["ZM", "894", "Zambia"],
  ["ZW", "716", "Zimbabwe"],
]

const northAmerica: Row[] = [
  ["AG", "028", "Antigua and Barbuda"], ["BS", "044", "Bahamas"], ["BB", "052", "Barbados"], ["BZ", "084", "Belize"],
  ["CA", "124", "Canada"], ["CR", "188", "Costa Rica"], ["CU", "192", "Cuba"], ["DM", "212", "Dominica"],
  ["DO", "214", "Dominican Republic"], ["SV", "222", "El Salvador"], ["GD", "308", "Grenada"],
  ["GT", "320", "Guatemala"], ["HT", "332", "Haiti"], ["HN", "340", "Honduras"], ["JM", "388", "Jamaica"],
  ["MX", "484", "Mexico"], ["NI", "558", "Nicaragua"], ["PA", "591", "Panama"],
  ["KN", "659", "Saint Kitts and Nevis"], ["LC", "662", "Saint Lucia"],
  ["VC", "670", "Saint Vincent and the Grenadines"], ["TT", "780", "Trinidad and Tobago"],
  ["US", "840", "United States"],
]

const southAmerica: Row[] = [
  ["AR", "032", "Argentina"], ["BO", "068", "Bolivia"], ["BR", "076", "Brazil"], ["CL", "152", "Chile"],
  ["CO", "170", "Colombia"], ["EC", "218", "Ecuador"], ["GY", "328", "Guyana"], ["PY", "600", "Paraguay"],
  ["PE", "604", "Peru"], ["SR", "740", "Suriname"], ["UY", "858", "Uruguay"], ["VE", "862", "Venezuela"],
]

const oceania: Row[] = [
  ["AU", "036", "Australia"], ["FJ", "242", "Fiji"], ["KI", "296", "Kiribati"], ["MH", "584", "Marshall Islands"],
  ["FM", "583", "Micronesia"], ["NR", "520", "Nauru"], ["NZ", "554", "New Zealand"], ["PW", "585", "Palau"],
  ["PG", "598", "Papua New Guinea"], ["WS", "882", "Samoa"], ["SB", "090", "Solomon Islands"], ["TO", "776", "Tonga"],
  ["TV", "798", "Tuvalu"], ["VU", "548", "Vanuatu"],
]

const groups = [
  ["europe", europe],
  ["asia", asia],
  ["africa", africa],
  ["north-america", northAmerica],
  ["south-america", southAmerica],
  ["oceania", oceania],
] as const

const observers = new Set(["VA", "PS"])

const antarctica: Country = {
  code: "AQ",
  numeric: "010",
  name: "Antarctica",
  continent: "antarctica",
  status: "territory",
}

export const countries: readonly Country[] = groups
  .flatMap(([continent, rows]) =>
    rows.map(([code, numeric, name]) => ({
      code,
      numeric,
      name,
      continent,
      status: observers.has(code) ? ("observer" as const) : ("un-member" as const),
    })),
  )
  .concat(antarctica)
  .toSorted((a, b) => a.name.localeCompare(b.name))
