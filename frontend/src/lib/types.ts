export type Status = 'scheduled' | 'open' | 'assigned' | 'at_pickup' | 'in_transit' | 'at_dropoff' | 'delivered' | 'completed' | 'cancelled' | 'expired' | 'failed' | 'disputed' | 'refunded'
export type Category = 'document' | 'book' | 'stationery' | 'food' | 'electronics' | 'clothing' | 'other'
export type Size = 'envelope' | 'small' | 'medium' | 'large'
export type Priority = 'normal' | 'express' | 'urgent'
export interface Pt { x: number; y: number }
export interface Stop extends Pt { location_id: number; code: string; name: string; floor: number; indoor: boolean; room?: string | null }
export interface Me { id: string; email: string; full_name: string; phone: string | null; role: 'member' | 'admin'; created_at: string; balance: number; unread: number; partner: { status: 'pending' | 'approved' | 'rejected' | 'suspended'; is_online: boolean; review_note: string | null } | null }
export interface Delivery {
  id: string; code: string; status: Status; category: Category; size: Size; priority: Priority; description: string; distance_m: number; eta_minutes: number; difficulty: 1 | 2 | 3; reward: number
  scheduled_for: string | null; created_at: string; expires_at: string; published_at: string | null; pickup: Stop; dropoff: Stop
  customer: { name: string; rating: number | null; phone?: string }; partner?: { name: string; rating: number | null; completed: number; phone?: string }
  instructions?: string | null; declared_value?: number; pickup_contact?: string | null; recipient_name?: string; recipient_phone?: string | null; assigned_at?: string | null; delivered_at?: string | null; completed_at?: string | null; closed_at?: string | null; close_reason?: string | null
  charge?: number; commission?: number; price_breakdown?: { label: string; amount: number }[]
}
export interface DeliveryDetail extends Delivery { viewer: 'customer' | 'partner' | 'admin'; path: (Pt & { id: string })[]; events: { status: Status; note: string | null; created_at: string }[]; position: (Pt & { source: string; created_at: string }) | null; my_rating: number | null; case_id: number | null; codes?: { pickup: string | null; dropoff: string | null }; can_dispute?: boolean }
export interface Job extends Delivery { away_m: number | null; fits: boolean; recommended?: boolean; hold: { kind: 'offered' | 'reserved'; expires_at: string } | null }
export interface Loc extends Pt { id: number; code: string; name: string; kind: string; zone_id: number; building_id: number | null; node_id: string; fixed_floor: number | null; is_active: boolean; position_verified: boolean; floor_min: number; floor_max: number }
export interface Campus { zones: { id: number; code: string; name: string; is_active: boolean }[]; buildings: { id: number; code: string; name: string; floor_min: number; floor_max: number }[]; locations: Loc[]; nodes: (Pt & { id: string; is_indoor: boolean })[]; edges: { a: string; b: string; length_m: number; is_open: boolean }[] }
export interface Config { password_reset: boolean; email_domains: string[]; topup_methods: { method: string; number: string }[]; desk_instructions: string; min_topup: number; max_topup: number; min_withdrawal: number; max_withdrawal: number; hold_hours: number; base_fee: number; commission_pct: number; max_declared_value: number; cancel_fee_pct: number; schedule_lead_minutes: number; auto_confirm_minutes: number; max_active_jobs: number; peak_windows: { label: string; days: number[]; start: string; end: string; multiplier: number }[] }
export interface Quote { charge: number; reward: number; distance_m: number; floors: number; eta_minutes: number; difficulty: 1 | 2 | 3; path: (Pt & { id: string })[]; breakdown: { label: string; amount: number }[] }
export interface Txn { id: number; kind: string; memo: string; amount: number; balance_after: number; delivery_id: string | null; created_at: string }
export interface Ticket { id: number; kind: string; subject: string; status: 'open' | 'answered' | 'resolved'; resolution: string | null; created_at: string; updated_at: string; delivery_id: string | null; delivery_code: string | null; delivery_status: Status | null }
export interface TicketDetail extends Ticket { user_name: string; user_email: string; messages: { id: number; body: string; created_at: string; mine: boolean; sender: string; staff: boolean }[] }
