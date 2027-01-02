export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export interface Database {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: {
          extensions?: Json;
          operationName?: string;
          query?: string;
          variables?: Json;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      agent_api_rate_limits: {
        Row: {
          request_count: number;
          token_id: string;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          request_count?: number;
          token_id: string;
          window_start?: string;
        };
        Update: {
          request_count?: number;
          token_id?: string;
          window_start?: string;
        };
        Relationships: [
          {
            foreignKeyName: "agent_api_rate_limits_token_id_fkey";
            columns: ["token_id"];
            isOneToOne: true;
            referencedRelation: "agent_api_tokens";
            referencedColumns: ["id"];
          },
        ];
      };
      agent_api_tokens: {
        Row: {
          created_at: string;
          household_id: string;
          id: string;
          last_used_at: string | null;
          name: string;
          revoked_at: string | null;
          token_hash: string;
          token_prefix: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          household_id: string;
          id?: string;
          last_used_at?: string | null;
          name: string;
          revoked_at?: string | null;
          token_hash: string;
          token_prefix: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          household_id?: string;
          id?: string;
          last_used_at?: string | null;
          name?: string;
          revoked_at?: string | null;
          token_hash?: string;
          token_prefix?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "agent_api_tokens_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      barcode_rate_limits: {
        Row: {
          request_count: number;
          user_id: string;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          request_count?: number;
          user_id: string;
          window_start?: string;
        };
        Update: {
          request_count?: number;
          user_id?: string;
          window_start?: string;
        };
        Relationships: [];
      };
      categories: {
        Row: {
          color: string | null;
          created_at: string;
          days_use_after_opening: number | null;
          freeze_days: number;
          household_id: string;
          icon: string | null;
          id: string;
          kind: string;
          name: string;
          sort_order: number;
          thaw_days: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          color?: string | null;
          created_at?: string;
          days_use_after_opening?: number | null;
          freeze_days?: number;
          household_id?: string;
          icon?: string | null;
          id?: string;
          kind?: string;
          name: string;
          sort_order?: number;
          thaw_days?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          color?: string | null;
          created_at?: string;
          days_use_after_opening?: number | null;
          freeze_days?: number;
          household_id?: string;
          icon?: string | null;
          id?: string;
          kind?: string;
          name?: string;
          sort_order?: number;
          thaw_days?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "categories_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      chat_rate_limits: {
        Row: {
          request_count: number;
          user_id: string;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          request_count?: number;
          user_id: string;
          window_start?: string;
        };
        Update: {
          request_count?: number;
          user_id?: string;
          window_start?: string;
        };
        Relationships: [];
      };
      consumption_logs: {
        Row: {
          delta_amount: number;
          delta_unit: string;
          household_id: string;
          id: string;
          item_id: string;
          note: string | null;
          occurred_at: string;
          opened_remaining_after: number | null;
          opened_remaining_before: number | null;
          units_after: number;
          units_before: number;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          delta_amount: number;
          delta_unit: string;
          household_id?: string;
          id?: string;
          item_id: string;
          note?: string | null;
          occurred_at?: string;
          opened_remaining_after?: number | null;
          opened_remaining_before?: number | null;
          units_after: number;
          units_before: number;
          user_id: string;
        };
        Update: {
          delta_amount?: number;
          delta_unit?: string;
          household_id?: string;
          id?: string;
          item_id?: string;
          note?: string | null;
          occurred_at?: string;
          opened_remaining_after?: number | null;
          opened_remaining_before?: number | null;
          units_after?: number;
          units_before?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "consumption_logs_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "consumption_logs_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
        ];
      };
      custom_units: {
        Row: {
          created_at: string;
          household_id: string;
          id: string;
          name: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          household_id?: string;
          id?: string;
          name: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          household_id?: string;
          id?: string;
          name?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "custom_units_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      floor_plan_item_placements: {
        Row: {
          created_at: string;
          floor_plan_id: string;
          id: string;
          item_id: string;
          object_id: string | null;
          rotation: number;
          updated_at: string;
          user_id: string;
          x: number;
          y: number;
          z: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          floor_plan_id: string;
          id?: string;
          item_id: string;
          object_id?: string | null;
          rotation?: number;
          updated_at?: string;
          user_id: string;
          x: number;
          y: number;
          z?: number;
        };
        Update: {
          created_at?: string;
          floor_plan_id?: string;
          id?: string;
          item_id?: string;
          object_id?: string | null;
          rotation?: number;
          updated_at?: string;
          user_id?: string;
          x?: number;
          y?: number;
          z?: number;
        };
        Relationships: [
          {
            foreignKeyName: "floor_plan_item_placements_shared_floor_plan_id_fkey";
            columns: ["floor_plan_id"];
            isOneToOne: false;
            referencedRelation: "floor_plans";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "floor_plan_item_placements_shared_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
        ];
      };
      floor_plan_storage_location_markers: {
        Row: {
          created_at: string;
          floor_plan_id: string;
          id: string;
          object_id: string | null;
          rotation: number;
          storage_location_id: string;
          updated_at: string;
          user_id: string;
          x: number;
          y: number;
          z: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          floor_plan_id: string;
          id?: string;
          object_id?: string | null;
          rotation?: number;
          storage_location_id: string;
          updated_at?: string;
          user_id: string;
          x: number;
          y: number;
          z?: number;
        };
        Update: {
          created_at?: string;
          floor_plan_id?: string;
          id?: string;
          object_id?: string | null;
          rotation?: number;
          storage_location_id?: string;
          updated_at?: string;
          user_id?: string;
          x?: number;
          y?: number;
          z?: number;
        };
        Relationships: [
          {
            foreignKeyName: "floor_plan_storage_location_markers_floor_plan_id_fkey";
            columns: ["floor_plan_id"];
            isOneToOne: false;
            referencedRelation: "floor_plans";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "floor_plan_storage_location_markers_storage_location_id_fkey";
            columns: ["storage_location_id"];
            isOneToOne: false;
            referencedRelation: "storage_locations";
            referencedColumns: ["id"];
          },
        ];
      };
      floor_plans: {
        Row: {
          created_at: string;
          document: NonNullable<Json>;
          id: string;
          name: string;
          revision: number;
          schema_version: number;
          storage_location_id: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          document: NonNullable<Json>;
          id?: string;
          name: string;
          revision?: number;
          schema_version?: number;
          storage_location_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          document?: NonNullable<Json>;
          id?: string;
          name?: string;
          revision?: number;
          schema_version?: number;
          storage_location_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "floor_plans_shared_storage_location_id_fkey";
            columns: ["storage_location_id"];
            isOneToOne: false;
            referencedRelation: "storage_locations";
            referencedColumns: ["id"];
          },
        ];
      };
      household_invite_attempts: {
        Row: {
          attempt_count: number;
          first_attempt_at: string;
          last_attempt_at: string;
          locked_until: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempt_count?: number;
          first_attempt_at?: string;
          last_attempt_at?: string;
          locked_until?: string | null;
          user_id: string;
        };
        Update: {
          attempt_count?: number;
          first_attempt_at?: string;
          last_attempt_at?: string;
          locked_until?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      household_invites: {
        Row: {
          code: string;
          created_at: string;
          created_by: string;
          expires_at: string;
          household_id: string;
          id: string;
          redeemed_at: string | null;
          redeemed_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          code: string;
          created_at?: string;
          created_by: string;
          expires_at: string;
          household_id: string;
          id?: string;
          redeemed_at?: string | null;
          redeemed_by?: string | null;
        };
        Update: {
          code?: string;
          created_at?: string;
          created_by?: string;
          expires_at?: string;
          household_id?: string;
          id?: string;
          redeemed_at?: string | null;
          redeemed_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "household_invites_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      household_members: {
        Row: {
          display_name: string | null;
          household_id: string;
          joined_at: string;
          role: Database["public"]["Enums"]["household_role"];
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          display_name?: string | null;
          household_id: string;
          joined_at?: string;
          role?: Database["public"]["Enums"]["household_role"];
          user_id: string;
        };
        Update: {
          display_name?: string | null;
          household_id?: string;
          joined_at?: string;
          role?: Database["public"]["Enums"]["household_role"];
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "household_members_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      households: {
        Row: {
          created_at: string;
          created_by: string;
          id: string;
          name: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          id?: string;
          name: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          id?: string;
          name?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      item_lots: {
        Row: {
          created_at: string;
          effective_expiry_date: string | null;
          expiry_date: string | null;
          freeze_days: number | null;
          frozen_at: string | null;
          household_id: string;
          id: string;
          item_id: string;
          opened_at: string | null;
          opened_remaining: number | null;
          origin_lot_id: string | null;
          purchase_date: string | null;
          purchased_units: number;
          store_name: string | null;
          thaw_days: number | null;
          thawed_at: string | null;
          unit_price: number | null;
          units: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          effective_expiry_date?: never;
          expiry_date?: string | null;
          freeze_days?: number | null;
          frozen_at?: string | null;
          household_id?: string;
          id?: string;
          item_id: string;
          opened_at?: string | null;
          opened_remaining?: number | null;
          origin_lot_id?: string | null;
          purchase_date?: string | null;
          purchased_units: number;
          store_name?: string | null;
          thaw_days?: number | null;
          thawed_at?: string | null;
          unit_price?: number | null;
          units?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          effective_expiry_date?: never;
          expiry_date?: string | null;
          freeze_days?: number | null;
          frozen_at?: string | null;
          household_id?: string;
          id?: string;
          item_id?: string;
          opened_at?: string | null;
          opened_remaining?: number | null;
          origin_lot_id?: string | null;
          purchase_date?: string | null;
          purchased_units?: number;
          store_name?: string | null;
          thaw_days?: number | null;
          thawed_at?: string | null;
          unit_price?: number | null;
          units?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "item_lots_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "item_lots_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
        ];
      };
      item_tags: {
        Row: {
          color: string | null;
          created_at: string;
          household_id: string;
          id: string;
          name: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          color?: string | null;
          created_at?: string;
          household_id?: string;
          id?: string;
          name: string;
          user_id: string;
        };
        Update: {
          color?: string | null;
          created_at?: string;
          household_id?: string;
          id?: string;
          name?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "item_tags_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      items: {
        Row: {
          auto_archive_dismissed_expiry: string | null;
          auto_reorder: boolean;
          barcode: string | null;
          category_id: string | null;
          content_amount: number;
          content_unit: string;
          created_at: string | null;
          days_use_after_opening: number | null;
          deleted_at: string | null;
          deletion_reason: string | null;
          expiry_date: string | null;
          expiry_type: string | null;
          frozen_lot_count: number;
          household_id: string;
          id: string;
          image_path: string | null;
          item_type: string | null;
          last_verified_at: string | null;
          minimum_stock: number | null;
          name: string;
          notes: string | null;
          opened_at: string | null;
          opened_remaining: number | null;
          pin_x: number | null;
          pin_y: number | null;
          purchase_date: string | null;
          receipt_path: string | null;
          reorder_lead_days: number | null;
          reorder_threshold: number | null;
          storage_location_id: string | null;
          units: number;
          updated_at: string | null;
          user_id: string;
          warranty_path: string | null;
          warranty_until: string | null;
        };
        ComputedFields: never;
        Insert: {
          auto_archive_dismissed_expiry?: string | null;
          auto_reorder?: boolean;
          barcode?: string | null;
          category_id?: string | null;
          content_amount?: number;
          content_unit?: string;
          created_at?: string | null;
          days_use_after_opening?: number | null;
          deleted_at?: string | null;
          deletion_reason?: string | null;
          expiry_date?: string | null;
          expiry_type?: string | null;
          frozen_lot_count?: number;
          household_id?: string;
          id?: string;
          image_path?: string | null;
          item_type?: string | null;
          last_verified_at?: string | null;
          minimum_stock?: number | null;
          name: string;
          notes?: string | null;
          opened_at?: string | null;
          opened_remaining?: number | null;
          pin_x?: number | null;
          pin_y?: number | null;
          purchase_date?: string | null;
          receipt_path?: string | null;
          reorder_lead_days?: number | null;
          reorder_threshold?: number | null;
          storage_location_id?: string | null;
          units?: number;
          updated_at?: string | null;
          user_id: string;
          warranty_path?: string | null;
          warranty_until?: string | null;
        };
        Update: {
          auto_archive_dismissed_expiry?: string | null;
          auto_reorder?: boolean;
          barcode?: string | null;
          category_id?: string | null;
          content_amount?: number;
          content_unit?: string;
          created_at?: string | null;
          days_use_after_opening?: number | null;
          deleted_at?: string | null;
          deletion_reason?: string | null;
          expiry_date?: string | null;
          expiry_type?: string | null;
          frozen_lot_count?: number;
          household_id?: string;
          id?: string;
          image_path?: string | null;
          item_type?: string | null;
          last_verified_at?: string | null;
          minimum_stock?: number | null;
          name?: string;
          notes?: string | null;
          opened_at?: string | null;
          opened_remaining?: number | null;
          pin_x?: number | null;
          pin_y?: number | null;
          purchase_date?: string | null;
          receipt_path?: string | null;
          reorder_lead_days?: number | null;
          reorder_threshold?: number | null;
          storage_location_id?: string | null;
          units?: number;
          updated_at?: string | null;
          user_id?: string;
          warranty_path?: string | null;
          warranty_until?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "items_category_id_fkey";
            columns: ["category_id"];
            isOneToOne: false;
            referencedRelation: "categories";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "items_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "items_storage_location_id_fkey";
            columns: ["storage_location_id"];
            isOneToOne: false;
            referencedRelation: "storage_locations";
            referencedColumns: ["id"];
          },
        ];
      };
      items_to_tags: {
        Row: {
          household_id: string;
          item_id: string;
          tag_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          household_id?: string;
          item_id: string;
          tag_id: string;
          user_id: string;
        };
        Update: {
          household_id?: string;
          item_id?: string;
          tag_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "items_to_tags_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "items_to_tags_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "items_to_tags_tag_id_fkey";
            columns: ["tag_id"];
            isOneToOne: false;
            referencedRelation: "item_tags";
            referencedColumns: ["id"];
          },
        ];
      };
      lot_freezing_events: {
        Row: {
          action: string;
          effective_expiry_date: string | null;
          freeze_days: number;
          household_id: string;
          id: string;
          item_name: string;
          lot_id: string;
          occurred_at: string;
          origin_lot_id: string | null;
          original_expiry_date: string | null;
          thaw_days: number;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          effective_expiry_date?: string | null;
          freeze_days: number;
          household_id: string;
          id?: string;
          item_name: string;
          lot_id: string;
          occurred_at: string;
          origin_lot_id?: string | null;
          original_expiry_date?: string | null;
          thaw_days: number;
        };
        Update: {
          action?: string;
          effective_expiry_date?: string | null;
          freeze_days?: number;
          household_id?: string;
          id?: string;
          item_name?: string;
          lot_id?: string;
          occurred_at?: string;
          origin_lot_id?: string | null;
          original_expiry_date?: string | null;
          thaw_days?: number;
        };
        Relationships: [
          {
            foreignKeyName: "lot_freezing_events_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      low_stock_notification_states: {
        Row: {
          item_id: string;
          notified_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          item_id: string;
          notified_at?: string;
          user_id: string;
        };
        Update: {
          item_id?: string;
          notified_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "low_stock_notification_states_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
        ];
      };
      meal_plans: {
        Row: {
          created_at: string;
          executed_at: string | null;
          id: string;
          note: string | null;
          planned_date: string;
          recipe_id: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          executed_at?: string | null;
          id?: string;
          note?: string | null;
          planned_date: string;
          recipe_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          executed_at?: string | null;
          id?: string;
          note?: string | null;
          planned_date?: string;
          recipe_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "meal_plans_recipe_id_fkey";
            columns: ["recipe_id"];
            isOneToOne: false;
            referencedRelation: "recipes";
            referencedColumns: ["id"];
          },
        ];
      };
      menu_recipe_ingredients: {
        Row: {
          consume_amount: number | null;
          created_at: string;
          household_id: string;
          id: string;
          item_id: string | null;
          name: string;
          position: number;
          quantity: number | null;
          recipe_id: string;
          unit: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          consume_amount?: number | null;
          created_at?: string;
          household_id: string;
          id?: string;
          item_id?: string | null;
          name: string;
          position?: number;
          quantity?: number | null;
          recipe_id: string;
          unit?: string | null;
          updated_at?: string;
        };
        Update: {
          consume_amount?: number | null;
          created_at?: string;
          household_id?: string;
          id?: string;
          item_id?: string | null;
          name?: string;
          position?: number;
          quantity?: number | null;
          recipe_id?: string;
          unit?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "menu_recipe_ingredients_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "menu_recipe_ingredients_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "menu_recipe_ingredients_recipe_id_fkey";
            columns: ["recipe_id"];
            isOneToOne: false;
            referencedRelation: "menu_recipes";
            referencedColumns: ["id"];
          },
        ];
      };
      menu_recipes: {
        Row: {
          cooked_at: string | null;
          created_at: string;
          description: string | null;
          household_id: string;
          id: string;
          image_path: string | null;
          meal_slot: string;
          name: string;
          planned_date: string;
          position: number;
          servings: number | null;
          source: string | null;
          steps: NonNullable<Json>;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          cooked_at?: string | null;
          created_at?: string;
          description?: string | null;
          household_id: string;
          id?: string;
          image_path?: string | null;
          meal_slot: string;
          name: string;
          planned_date: string;
          position?: number;
          servings?: number | null;
          source?: string | null;
          steps?: NonNullable<Json>;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          cooked_at?: string | null;
          created_at?: string;
          description?: string | null;
          household_id?: string;
          id?: string;
          image_path?: string | null;
          meal_slot?: string;
          name?: string;
          planned_date?: string;
          position?: number;
          servings?: number | null;
          source?: string | null;
          steps?: NonNullable<Json>;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "menu_recipes_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      notification_failures: {
        Row: {
          channel: "push" | "email";
          failed_at: string;
          failure_code:
            | "push_config_missing"
            | "push_subscriptions_unavailable"
            | "push_no_subscriptions"
            | "push_delivery_failed"
            | "email_config_missing"
            | "email_address_missing"
            | "email_delivery_failed";
          id: string;
          notification_type: "expiry" | "waste_digest" | "low_stock";
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          channel: "push" | "email";
          failed_at?: string;
          failure_code:
            | "push_config_missing"
            | "push_subscriptions_unavailable"
            | "push_no_subscriptions"
            | "push_delivery_failed"
            | "email_config_missing"
            | "email_address_missing"
            | "email_delivery_failed";
          id?: string;
          notification_type: "expiry" | "waste_digest" | "low_stock";
          user_id: string;
        };
        Update: {
          channel?: "push" | "email";
          failed_at?: string;
          failure_code?:
            | "push_config_missing"
            | "push_subscriptions_unavailable"
            | "push_no_subscriptions"
            | "push_delivery_failed"
            | "email_config_missing"
            | "email_address_missing"
            | "email_delivery_failed";
          id?: string;
          notification_type?: "expiry" | "waste_digest" | "low_stock";
          user_id?: string;
        };
        Relationships: [];
      };
      notification_logs: {
        Row: {
          created_at: string;
          id: string;
          item_count: number;
          sent_on: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          item_count?: number;
          sent_on?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          item_count?: number;
          sent_on?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      notification_preferences: {
        Row: {
          email_address: string | null;
          email_enabled: boolean;
          low_stock_enabled: boolean;
          notify_at: string;
          push_enabled: boolean;
          threshold_days: number;
          timezone: string;
          updated_at: string;
          user_id: string;
          warranty_enabled: boolean;
          waste_digest_enabled: boolean;
        };
        ComputedFields: never;
        Insert: {
          email_address?: string | null;
          email_enabled?: boolean;
          low_stock_enabled?: boolean;
          notify_at?: string;
          push_enabled?: boolean;
          threshold_days?: number;
          timezone?: string;
          updated_at?: string;
          user_id: string;
          warranty_enabled?: boolean;
          waste_digest_enabled?: boolean;
        };
        Update: {
          email_address?: string | null;
          email_enabled?: boolean;
          low_stock_enabled?: boolean;
          notify_at?: string;
          push_enabled?: boolean;
          threshold_days?: number;
          timezone?: string;
          updated_at?: string;
          user_id?: string;
          warranty_enabled?: boolean;
          waste_digest_enabled?: boolean;
        };
        Relationships: [];
      };
      push_subscriptions: {
        Row: {
          auth: string;
          created_at: string;
          endpoint: string;
          id: string;
          p256dh: string;
          user_agent: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          auth: string;
          created_at?: string;
          endpoint: string;
          id?: string;
          p256dh: string;
          user_agent?: string | null;
          user_id: string;
        };
        Update: {
          auth?: string;
          created_at?: string;
          endpoint?: string;
          id?: string;
          p256dh?: string;
          user_agent?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      receipt_scan_rate_limits: {
        Row: {
          request_count: number;
          user_id: string;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          request_count?: number;
          user_id: string;
          window_start?: string;
        };
        Update: {
          request_count?: number;
          user_id?: string;
          window_start?: string;
        };
        Relationships: [];
      };
      recipe_items: {
        Row: {
          amount: number;
          created_at: string;
          household_id: string;
          id: string;
          item_id: string;
          recipe_id: string;
        };
        ComputedFields: never;
        Insert: {
          amount: number;
          created_at?: string;
          household_id?: string;
          id?: string;
          item_id: string;
          recipe_id: string;
        };
        Update: {
          amount?: number;
          created_at?: string;
          household_id?: string;
          id?: string;
          item_id?: string;
          recipe_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "recipe_items_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "recipe_items_item_id_fkey";
            columns: ["item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "recipe_items_recipe_id_fkey";
            columns: ["recipe_id"];
            isOneToOne: false;
            referencedRelation: "recipes";
            referencedColumns: ["id"];
          },
        ];
      };
      recipe_rate_limits: {
        Row: {
          request_count: number;
          user_id: string;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          request_count?: number;
          user_id: string;
          window_start?: string;
        };
        Update: {
          request_count?: number;
          user_id?: string;
          window_start?: string;
        };
        Relationships: [];
      };
      recipes: {
        Row: {
          created_at: string;
          household_id: string;
          id: string;
          name: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          household_id?: string;
          id?: string;
          name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          household_id?: string;
          id?: string;
          name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "recipes_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      scheduled_notification_attempts: {
        Row: {
          item_keys: string[];
          last_attempt_hour: number;
          local_date: string;
          notification_type: string;
          notify_hour: number;
          schedule_key: string;
          state: string;
          timezone: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          item_keys: string[];
          last_attempt_hour: number;
          local_date: string;
          notification_type: string;
          notify_hour: number;
          schedule_key: string;
          state: string;
          timezone: string;
          user_id: string;
        };
        Update: {
          item_keys?: string[];
          last_attempt_hour?: number;
          local_date?: string;
          notification_type?: string;
          notify_hour?: number;
          schedule_key?: string;
          state?: string;
          timezone?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      security_reset_attempts: {
        Row: {
          attempt_count: number;
          first_attempt_at: string;
          identifier: string;
          last_attempt_at: string;
          locked_until: string | null;
          scope: string;
        };
        ComputedFields: never;
        Insert: {
          attempt_count?: number;
          first_attempt_at?: string;
          identifier: string;
          last_attempt_at?: string;
          locked_until?: string | null;
          scope: string;
        };
        Update: {
          attempt_count?: number;
          first_attempt_at?: string;
          identifier?: string;
          last_attempt_at?: string;
          locked_until?: string | null;
          scope?: string;
        };
        Relationships: [];
      };
      shelf_scan_rate_limits: {
        Row: {
          request_count: number;
          user_id: string;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          request_count?: number;
          user_id: string;
          window_start?: string;
        };
        Update: {
          request_count?: number;
          user_id?: string;
          window_start?: string;
        };
        Relationships: [];
      };
      shopping_list_archive: {
        Row: {
          archived_at: string;
          desired_units: number;
          household_id: string;
          id: string;
          name: string;
          note: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string;
          desired_units?: number;
          household_id?: string;
          id?: string;
          name: string;
          note?: string | null;
          user_id: string;
        };
        Update: {
          archived_at?: string;
          desired_units?: number;
          household_id?: string;
          id?: string;
          name?: string;
          note?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shopping_list_archive_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      shopping_list_items: {
        Row: {
          auto_added: boolean;
          created_at: string;
          created_item_id: string | null;
          desired_units: number;
          household_id: string;
          id: string;
          linked_item_id: string | null;
          name: string;
          note: string | null;
          purchased_at: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          auto_added?: boolean;
          created_at?: string;
          created_item_id?: string | null;
          desired_units?: number;
          household_id?: string;
          id?: string;
          linked_item_id?: string | null;
          name: string;
          note?: string | null;
          purchased_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          auto_added?: boolean;
          created_at?: string;
          created_item_id?: string | null;
          desired_units?: number;
          household_id?: string;
          id?: string;
          linked_item_id?: string | null;
          name?: string;
          note?: string | null;
          purchased_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shopping_list_items_created_item_id_fkey";
            columns: ["created_item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shopping_list_items_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shopping_list_items_linked_item_id_fkey";
            columns: ["linked_item_id"];
            isOneToOne: false;
            referencedRelation: "items";
            referencedColumns: ["id"];
          },
        ];
      };
      shopping_list_template_items: {
        Row: {
          created_at: string;
          desired_units: number;
          household_id: string;
          id: string;
          name: string;
          template_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          desired_units?: number;
          household_id?: string;
          id?: string;
          name: string;
          template_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          desired_units?: number;
          household_id?: string;
          id?: string;
          name?: string;
          template_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shopping_list_template_items_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "shopping_list_template_items_template_id_fkey";
            columns: ["template_id"];
            isOneToOne: false;
            referencedRelation: "shopping_list_templates";
            referencedColumns: ["id"];
          },
        ];
      };
      shopping_list_templates: {
        Row: {
          created_at: string;
          household_id: string;
          id: string;
          name: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          household_id?: string;
          id?: string;
          name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          household_id?: string;
          id?: string;
          name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "shopping_list_templates_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      storage_locations: {
        Row: {
          created_at: string;
          household_id: string;
          icon: string | null;
          id: string;
          name: string;
          photo_path: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          household_id?: string;
          icon?: string | null;
          id?: string;
          name: string;
          photo_path?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          household_id?: string;
          icon?: string | null;
          id?: string;
          name?: string;
          photo_path?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "storage_locations_household_id_fkey";
            columns: ["household_id"];
            isOneToOne: false;
            referencedRelation: "households";
            referencedColumns: ["id"];
          },
        ];
      };
      user_security_questions: {
        Row: {
          answer_hash: string;
          created_at: string;
          email: string;
          question: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          answer_hash: string;
          created_at?: string;
          email: string;
          question: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          answer_hash?: string;
          created_at?: string;
          email?: string;
          question?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      user_settings: {
        Row: {
          auto_archive_after_days: number | null;
          created_at: string;
          default_unit: string;
          expiry_warning_days: number;
          language: string;
          last_backup_export_at: string | null;
          low_stock_forecast_days: number;
          monthly_budget: number | null;
          notify_at: string;
          stocktake_alert_days: number;
          stocktake_alert_enabled: boolean;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          auto_archive_after_days?: number | null;
          created_at?: string;
          default_unit?: string;
          expiry_warning_days?: number;
          language?: string;
          last_backup_export_at?: string | null;
          low_stock_forecast_days?: number;
          monthly_budget?: number | null;
          notify_at?: string;
          stocktake_alert_days?: number;
          stocktake_alert_enabled?: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          auto_archive_after_days?: number | null;
          created_at?: string;
          default_unit?: string;
          expiry_warning_days?: number;
          language?: string;
          last_backup_export_at?: string | null;
          low_stock_forecast_days?: number;
          monthly_budget?: number | null;
          notify_at?: string;
          stocktake_alert_days?: number;
          stocktake_alert_enabled?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      waste_streaks: {
        Row: {
          current_streak_weeks: number;
          last_evaluated_week: string | null;
          longest_streak_weeks: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          current_streak_weeks?: number;
          last_evaluated_week?: string | null;
          longest_streak_weeks?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          current_streak_weeks?: number;
          last_evaluated_week?: string | null;
          longest_streak_weeks?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      agent_api_check_rate_limit: {
        Args: { p_token_id: string };
        Returns: {
          allowed: boolean;
          retry_after_seconds: number;
        }[];
      };
      agent_api_import_menu_plan: {
        Args: {
          p_default_source: string;
          p_household: string;
          p_payload: Json;
          p_user: string;
        };
        Returns: Json;
      };
      agent_api_resolve_token: {
        Args: { p_token_hash: string };
        Returns: {
          household_id: string;
          name: string;
          token_id: string;
          user_id: string;
        }[];
      };
      archive_purchased_shopping_items: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      auto_archive_expired_items: {
        Args: Record<PropertyKey, never>;
        Returns: {
          archived_at: string;
          id: string;
        }[];
      };
      bulk_consume_items: { Args: { p_item_ids: string[] }; Returns: undefined };
      check_barcode_rate_limit: {
        Args: Record<PropertyKey, never>;
        Returns: {
          allowed: boolean;
          retry_after_seconds: number;
        }[];
      };
      check_chat_rate_limit: {
        Args: Record<PropertyKey, never>;
        Returns: {
          allowed: boolean;
          retry_after_seconds: number;
        }[];
      };
      check_household_invite_rate_limit: {
        Args: Record<PropertyKey, never>;
        Returns: {
          allowed: boolean;
          retry_after_seconds: number;
        }[];
      };
      check_receipt_scan_rate_limit: {
        Args: Record<PropertyKey, never>;
        Returns: {
          allowed: boolean;
          retry_after_seconds: number;
        }[];
      };
      check_recipe_rate_limit: {
        Args: Record<PropertyKey, never>;
        Returns: {
          allowed: boolean;
          retry_after_seconds: number;
        }[];
      };
      check_security_reset_rate_limit: {
        Args: {
          p_base_lockout_minutes?: number;
          p_identifier: string;
          p_max_attempts?: number;
          p_max_lockout_minutes?: number;
          p_scope: string;
          p_window_minutes?: number;
        };
        Returns: {
          allowed: boolean;
          retry_after_seconds: number;
        }[];
      };
      check_shelf_scan_rate_limit: {
        Args: Record<PropertyKey, never>;
        Returns: {
          allowed: boolean;
          retry_after_seconds: number;
        }[];
      };
      claim_scheduled_notification_attempt: {
        Args: {
          p_date: string;
          p_hour: number;
          p_item_keys: string[];
          p_notify_hour: number;
          p_timezone: string;
          p_type: string;
          p_user_id: string;
        };
        Returns: string[];
      };
      create_agent_api_token: { Args: { p_name: string }; Returns: Json };
      create_household: { Args: { p_name: string }; Returns: string };
      delete_category_if_unused: { Args: { p_id: string }; Returns: undefined };
      delete_storage_location_if_unused: {
        Args: { p_id: string };
        Returns: undefined;
      };
      finish_scheduled_notification_attempt: {
        Args: {
          p_date: string;
          p_delivered: boolean;
          p_hour: number;
          p_item_keys: string[];
          p_notify_hour: number;
          p_timezone: string;
          p_type: string;
          p_user_id: string;
        };
        Returns: boolean;
      };
      import_items_batch: {
        Args: { p_duplicate_strategy: string; p_items: Json };
        Returns: {
          action: string;
          item_id: string;
        }[];
      };
      import_menu_plan: { Args: { p_payload: Json }; Returns: Json };
      list_orphan_menu_images: {
        Args: { p_grace_hours?: number; p_limit?: number };
        Returns: {
          name: string;
        }[];
      };
      redeem_household_invite: {
        Args: { p_code: string; p_confirm_personal_data_inaccessible?: boolean };
        Returns: {
          error_code: string;
          household_id: string;
        }[];
      };
      remove_household_member: {
        Args: { p_user_id: string };
        Returns: undefined;
      };
      rename_household: { Args: { p_name: string }; Returns: undefined };
      restore_shopping_item: { Args: { p_id: string }; Returns: undefined };
      save_recipe: {
        Args: { p_id: string | null; p_items: Json; p_name: string };
        Returns: string;
      };
      save_shopping_list_template: {
        Args: { p_id: string | null; p_items: Json; p_name: string };
        Returns: string;
      };
      set_household_member_display_name: {
        Args: { p_name: string };
        Returns: undefined;
      };
      set_lot_freezing: {
        Args: {
          p_action: string;
          p_expected_updated_at: string;
          p_freeze_days: number;
          p_lot_id: string;
          p_thaw_days: number;
        };
        Returns: {
          created_at: string;
          effective_expiry_date: string | null;
          expiry_date: string | null;
          freeze_days: number | null;
          frozen_at: string | null;
          household_id: string;
          id: string;
          item_id: string;
          opened_at: string | null;
          opened_remaining: number | null;
          origin_lot_id: string | null;
          purchase_date: string | null;
          purchased_units: number;
          store_name: string | null;
          thaw_days: number | null;
          thawed_at: string | null;
          unit_price: number | null;
          units: number;
          updated_at: string;
          user_id: string;
        };
        SetofOptions: {
          from: "*";
          to: "item_lots";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      set_partial_lot_freezing: {
        Args: {
          p_action: string;
          p_expected_updated_at: string;
          p_freeze_days: number;
          p_lot_id: string;
          p_thaw_days: number;
          p_units: number;
        };
        Returns: {
          created_at: string;
          effective_expiry_date: string | null;
          expiry_date: string | null;
          freeze_days: number | null;
          frozen_at: string | null;
          household_id: string;
          id: string;
          item_id: string;
          opened_at: string | null;
          opened_remaining: number | null;
          origin_lot_id: string | null;
          purchase_date: string | null;
          purchased_units: number;
          store_name: string | null;
          thaw_days: number | null;
          thawed_at: string | null;
          unit_price: number | null;
          units: number;
          updated_at: string;
          user_id: string;
        };
        SetofOptions: {
          from: "*";
          to: "item_lots";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      undo_auto_archive: {
        Args: { p_archived_at: string; p_item_ids: string[] };
        Returns: number;
      };
    };
    Enums: {
      household_role: "owner" | "member";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      household_role: ["owner", "member"],
    },
  },
} as const;
