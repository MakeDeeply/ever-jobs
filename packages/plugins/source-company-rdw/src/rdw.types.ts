export interface RdwJobCard {
  title: string;
  detailUrl: string;
  requisitionId: string | null;
  workplaceTypeText: string | null;
  workplaceTypeValue: string | null;
  locationText: string | null;
  department: string | null;
  summary: string | null;
}

export interface RdwSearchPageInfo {
  cards: RdwJobCard[];
  hasNext: boolean;
  nextPageUrl: string | null;
  nextPageNum: number | null;
  currentPage: number;
  rangeStart: number | null;
  rangeEnd: number | null;
  total: number | null;
  hasListingStructure: boolean;
  hasPaginationControls: boolean;
  missingNextLink: boolean;
}
