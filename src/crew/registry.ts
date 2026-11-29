/**
 * FICTIONAL DEMO DATA. One directory of the businesses in Fennel & Fig's crew, shared by the cash
 * ledger (src/cash) and the network (src/network) so names, roles and membership never drift.
 */
export type Membership = "member" | "off_platform";
export type CrewRole = "customer" | "supplier" | "partner";

export interface CrewParty {
  id: string;
  name: string;
  shortName: string;
  industry: string;
  contact: string;
  roles: CrewRole[];
  /** member = on Cash Crew, so asks and replies go through the network; off_platform = recorded by the owner. */
  membership: Membership;
}

export const HOME_BUSINESS = {
  id: "fennel-and-fig",
  name: "Fennel & Fig Grocers",
  location: "Oxford",
  description: "Independent grocer with a shop and wholesale accounts for local cafés, hotels and kitchens",
} as const;

export const CREW: CrewParty[] = [
  { id: "riverside-cafe", name: "Riverside Café", shortName: "Riverside", industry: "Hospitality", contact: "accounts@riverside-cafe.example", roles: ["customer"], membership: "member" },
  { id: "cherwell-packaging", name: "Cherwell Packaging", shortName: "Cherwell", industry: "Packaging", contact: "credit@cherwell-packaging.example", roles: ["supplier"], membership: "member" },
  { id: "ember-basil", name: "Ember & Basil Pizza", shortName: "Ember & Basil", industry: "Hospitality", contact: "kitchen@ember-basil.example", roles: ["partner"], membership: "member" },
  { id: "fieldfare-kitchen", name: "Fieldfare Kitchen", shortName: "Fieldfare", industry: "Hospitality", contact: "orders@fieldfare-kitchen.example", roles: ["partner"], membership: "member" },
  { id: "kiln-hearth", name: "Kiln & Hearth Bakery", shortName: "Kiln & Hearth", industry: "Bakery", contact: "hello@kiln-hearth.example", roles: ["partner"], membership: "member" },
  { id: "jericho-deli", name: "Jericho Deli", shortName: "Jericho Deli", industry: "Hospitality", contact: "hello@jericho-deli.example", roles: ["customer"], membership: "off_platform" },
  { id: "northgate-hotels", name: "Northgate Hotels", shortName: "Northgate", industry: "Hospitality", contact: "purchase.ledger@northgate-hotels.example", roles: ["customer"], membership: "off_platform" },
  { id: "oxford-community-kitchen", name: "Oxford Community Kitchen", shortName: "Community Kitchen", industry: "Community", contact: "finance@community-kitchen.example", roles: ["customer"], membership: "off_platform" },
  { id: "iffley-tearoom", name: "Iffley Tearoom", shortName: "Iffley Tearoom", industry: "Hospitality", contact: "orders@iffley-tearoom.example", roles: ["customer"], membership: "off_platform" },
  { id: "summertown-bistro", name: "Summertown Bistro", shortName: "Summertown Bistro", industry: "Hospitality", contact: "office@summertown-bistro.example", roles: ["customer"], membership: "off_platform" },
  { id: "vale-fresh", name: "Vale Fresh Produce", shortName: "Vale Fresh", industry: "Fresh produce", contact: "accounts@valefresh.example", roles: ["supplier"], membership: "off_platform" },
  { id: "cotswold-dairy", name: "Cotswold Dairy", shortName: "Cotswold Dairy", industry: "Dairy", contact: "accounts@cotswold-dairy.example", roles: ["supplier"], membership: "off_platform" },
  { id: "botley-van-hire", name: "Botley Van Hire", shortName: "Botley Van Hire", industry: "Logistics", contact: "bookings@botley-vans.example", roles: ["supplier"], membership: "off_platform" },
];

export function crewParty(id: string): CrewParty {
  const party = CREW.find((p) => p.id === id);
  if (!party) throw new Error(`Unknown crew party: ${id}`);
  return party;
}

/** Identity fields for a ledger record. */
export function identity(id: string) {
  const { name, shortName, industry, contact } = crewParty(id);
  return { id, name, shortName, industry, contact };
}

/** In standalone mode no counterparty uses Cash Crew: every ask and reply is recorded by the owner. */
export function membershipOf(id: string, standalone = false): Membership {
  return standalone ? "off_platform" : (CREW.find((p) => p.id === id)?.membership ?? "off_platform");
}
