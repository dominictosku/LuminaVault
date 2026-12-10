import type { FurnitureKind } from './api.generated';

export type {
  ContainerDto as Container,
  DocumentAttachmentDto as DocumentAttachment,
  FurnitureDto as Furniture,
  FurnitureKind,
  HouseDto as House,
  ItemDto as Item,
  ItemInput,
  ItemPageDto as ItemPage,
  ItemPhotoDto as ItemPhoto,
  ItemStatsSummaryDto as StatsSummary,
  RoomDto as Room,
} from './api.generated';

export const FURNITURE_KINDS: FurnitureKind[] = [
  'Cabinet',
  'Drawer',
  'Shelf',
  'Wardrobe',
  'Desk',
  'Table',
  'Sofa',
  'Bed',
  'Box',
  'Other',
];
