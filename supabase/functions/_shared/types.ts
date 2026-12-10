/* Las formas de los docs que tocan las funciones. Copia reducida de
   src/data/types.ts (las funciones se despliegan solas, sin el front),
   más los campos que solo escribe el servidor. */

export type OrderStatus = "pendiente" | "pagado" | "devuelto" | "caducado";

export interface OrderItem { typeId: string; name: string; qty: number; unitCents: number }

export interface Order {
  id: string;
  number: number;
  eventId: string;
  email: string;
  name?: string;
  qty: number;
  amountCents: number;     // lo cobrado: con un código promocional de Stripe, ya con el descuento
  discountCents?: number;  // lo que quitó el código (amountCents + discountCents = precio de lista)
  items?: OrderItem[];     // sin líneas: pedido de antes de los tipos, todo «general»
  channel?: "online" | "puerta";
  method?: "efectivo" | "bizum" | "tarjeta";
  soldBy?: string;
  status: OrderStatus;
  newsletter: boolean;
  createdAt: string;
  token: string;
  // del servidor
  paidAt?: string;
  paymentIntent?: string;
  emailSentAt?: string;
  refundedAt?: string;
  refundEmailAt?: string;
  reminderSentAt?: string;
  thanksSentAt?: string;
}

export interface Ticket {
  code: string;
  orderId?: string;
  eventId: string;
  kind: "general" | "invitacion";
  typeId?: string;
  typeName?: string;
  holder?: string;
  status: "valida" | "usada" | "cancelada";
  email?: string;          // invitación mandada por email: a quién
  sentAt?: string;         // y cuándo (la última vez)
}

export interface TicketEvent {
  id: string;
  gigId: string;
  name: string;
  description: string;
  image?: string;
  priceCents: number;
  capacity: number;
  maxPerOrder: number;
  salesEnabled: boolean;
  salesEnd?: string;
  types?: { id: string; name: string; priceCents: number; channel: "online" | "puerta" | "ambos"; active: boolean; notice?: string; needsAdult?: boolean }[];
  notice?: string;                          // aviso de la sala para todo el concierto
  docs?: { name: string; url: string }[];   // archivos para descargar (autorización de menores…)
}

export interface Gig {
  id: string;
  date: string;
  time: string;
  doors?: string;
  city: string;
  venue: string;
  address?: string;
  status: "tentativo" | "confirmado" | "cancelado";
  published: boolean;
  ticketing: "propia" | "externa" | "ninguna";
  externalUrl?: string;
  poster?: string;         // cartel o post del concierto
  guest?: string;          // artista invitado
  acoustic?: boolean;      // en acústico
  schedule: unknown[];
  contacts: unknown[];
  checklist: Record<string, boolean>;
  bandsintownId?: string;
  [k: string]: unknown;
}

export interface Variant { id: string; label: string; stock: number }
export interface Product { id: string; name: string; priceCents: number; variants: Variant[]; archived?: boolean; published?: boolean; webMode?: "reservar" | "comprar"; image?: string }

/* Merch comprado online: una reserva (aparta stock) enlazada a un pedido web. */
export interface MerchMove {
  id: string; productId: string; variantId: string; kind: string; qty: number; unitCents: number;
  by: string; customer?: string; open?: boolean; online?: "pendiente" | "pagado"; paidAt?: string;
  payment?: string; refundedAt?: string; note?: string; at: string;
}
export interface MerchRequest {
  id: string; productId: string; variantId: string; qty: number; name: string; email: string; phone?: string; note?: string;
  status: "nueva" | "apartada" | "entregada" | "cancelada"; moveId?: string;
  pay?: "pendiente" | "pagado" | "caducado" | "devuelto"; amountCents?: number; discountCents?: number; paidAt?: string;
  stripeSession?: string; paymentIntent?: string; paidEmailAt?: string; refundEmailAt?: string; refundedAt?: string; createdAt: string;
}

export type Topic = "fechas" | "merch" | "lanzamientos";
export const TOPICS: Topic[] = ["fechas", "merch", "lanzamientos"];
