import type { Gender } from "@gedflow/api/domain/gender";

export type GenealogyRelationType =
  | 'partner'
  | 'parent-child'
  | 'birth'
  | 'adopted'
  | 'foster'
  | 'sealing'
  | 'step'
  | 'guardian'
  | 'other';

export interface GenealogyRelation {
  id?: string;
  type: GenealogyRelationType;
  personIds: string[];
  parentIds?: string[];
  childIds?: string[];
  familyId?: string;
  subtype?: string;
  startDate?: string;
  endDate?: string;
  pedigree?: string;
  adoptionBy?: string;
  events?: unknown[];
  customData?: Record<string, unknown>;
  source?: 'gedcom' | 'json' | 'inferred' | 'user';
}

export interface Datum {
  id: string;
  data: {
    gender: Gender;
    [key: string]: any;
  };
  rels: {
    parents: string[];
    spouses: string[];
    children: string[];
  };
  [key: string]: any;
}

export type Data = Datum[];
