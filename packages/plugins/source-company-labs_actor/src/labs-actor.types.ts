/** Optional role metadata from the chunk's `JSON.parse('{...}')` lookup map. */
export interface LabsActorRoleMeta {
  slug?: string;
  title?: string;
}

/** One role entry from the hiring chunk's embedded jobs array. */
export interface LabsActorJobEntry {
  id: string;
  slug?: string;
  title: string;
  team: string;
  location: string;
  type: string;
  summary: string;
  responsibilities: string[];
  requirementsHeading?: string;
  requirements: string[];
  niceToHave: string[];
}
