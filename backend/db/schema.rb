# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2026_12_31_090000) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "pg_catalog.plpgsql"
  enable_extension "pg_trgm"

  create_table "active_storage_attachments", force: :cascade do |t|
    t.string "name", null: false
    t.string "record_type", null: false
    t.bigint "record_id", null: false
    t.bigint "blob_id", null: false
    t.datetime "created_at", null: false
    t.index ["blob_id"], name: "index_active_storage_attachments_on_blob_id"
    t.index ["record_type", "record_id", "name", "blob_id"], name: "index_active_storage_attachments_uniqueness", unique: true
  end

  create_table "active_storage_blobs", force: :cascade do |t|
    t.string "key", null: false
    t.string "filename", null: false
    t.string "content_type"
    t.text "metadata"
    t.string "service_name", null: false
    t.bigint "byte_size", null: false
    t.string "checksum"
    t.datetime "created_at", null: false
    t.index ["key"], name: "index_active_storage_blobs_on_key", unique: true
  end

  create_table "active_storage_variant_records", force: :cascade do |t|
    t.bigint "blob_id", null: false
    t.string "variation_digest", null: false
    t.index ["blob_id", "variation_digest"], name: "index_active_storage_variant_records_uniqueness", unique: true
  end

  create_table "advisory_events", force: :cascade do |t|
    t.string "session_id", null: false
    t.string "advisory_key", null: false
    t.string "kind", null: false
    t.string "severity", null: false
    t.string "outcome", null: false
    t.string "context", null: false
    t.string "reason_code"
    t.text "reason_text"
    t.string "practitioner_fhir_id"
    t.string "user_login_id"
    t.string "order_reference"
    t.datetime "occurred_at", null: false
    t.datetime "created_at", null: false
    t.index ["kind", "occurred_at"], name: "index_advisory_events_on_kind_and_occurred_at"
    t.index ["session_id", "advisory_key", "outcome"], name: "index_advisory_events_on_session_key_outcome", unique: true
  end

  create_table "bulletin_posts", force: :cascade do |t|
    t.string "title", null: false
    t.text "body", default: "", null: false
    t.boolean "pinned", default: false, null: false
    t.date "published_from", null: false
    t.date "published_until"
    t.string "author_id"
    t.string "author_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["pinned", "published_from"], name: "index_bulletin_posts_on_pinned_and_published_from"
    t.index ["published_until"], name: "index_bulletin_posts_on_published_until"
  end

  create_table "cds_services", force: :cascade do |t|
    t.string "name", null: false
    t.string "base_url", null: false
    t.string "auth_token"
    t.boolean "enabled", default: true, null: false
    t.integer "position", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "client_id"
  end

  create_table "chart_definitions", force: :cascade do |t|
    t.string "code", null: false
    t.string "scope", null: false
    t.string "owner_id"
    t.string "owner_name"
    t.string "name", null: false
    t.jsonb "definition", default: {}, null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_chart_definitions_on_code", unique: true
    t.index ["scope", "owner_id"], name: "index_chart_definitions_on_scope_and_owner_id"
  end

  create_table "clinical_dashboards", force: :cascade do |t|
    t.string "code", null: false
    t.string "scope", null: false
    t.string "owner_id"
    t.string "owner_name"
    t.string "name", null: false
    t.jsonb "definition", default: {}, null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_clinical_dashboards_on_code", unique: true
    t.index ["scope", "owner_id"], name: "index_clinical_dashboards_on_scope_and_owner_id"
  end

  create_table "dashboards", force: :cascade do |t|
    t.string "code", null: false
    t.string "scope", null: false
    t.string "owner_id"
    t.string "owner_name"
    t.string "name", null: false
    t.jsonb "definition", default: {}, null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_dashboards_on_code", unique: true
    t.index ["scope", "owner_id"], name: "index_dashboards_on_scope_and_owner_id"
  end

  create_table "dicom_instances", force: :cascade do |t|
    t.string "sop_instance_uid", null: false
    t.string "study_instance_uid", null: false
    t.string "series_instance_uid", null: false
    t.string "patient_id", null: false
    t.string "sop_class_uid", null: false
    t.string "transfer_syntax_uid"
    t.string "modality"
    t.integer "series_number"
    t.integer "instance_number"
    t.integer "number_of_frames"
    t.string "series_description"
    t.string "body_part"
    t.string "study_date"
    t.string "study_time"
    t.string "study_description"
    t.string "accession_number"
    t.string "institution_name"
    t.text "source_patient_id"
    t.text "source_patient_name"
    t.bigint "byte_size", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["patient_id", "study_instance_uid"], name: "index_dicom_instances_on_patient_id_and_study_instance_uid"
    t.index ["sop_instance_uid"], name: "index_dicom_instances_on_sop_instance_uid", unique: true
    t.index ["study_instance_uid", "series_instance_uid", "instance_number"], name: "index_dicom_instances_on_study_series_number"
  end

  create_table "document_template_pages", force: :cascade do |t|
    t.bigint "document_template_id", null: false
    t.integer "page_number", null: false
    t.string "content_type", null: false
    t.binary "data", null: false
    t.integer "byte_size", null: false
    t.integer "width_px", null: false
    t.integer "height_px", null: false
    t.decimal "width_pt", precision: 8, scale: 2, null: false
    t.decimal "height_pt", precision: 8, scale: 2, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["document_template_id", "page_number"], name: "index_document_template_pages_on_template_and_number", unique: true
    t.index ["document_template_id"], name: "index_document_template_pages_on_document_template_id"
  end

  create_table "document_template_usages", force: :cascade do |t|
    t.string "practitioner_id", null: false
    t.string "template_code", null: false
    t.boolean "favorite", default: false, null: false
    t.datetime "used_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["practitioner_id", "template_code"], name: "index_document_template_usages_on_owner_and_template", unique: true
  end

  create_table "document_templates", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.bigint "file_category_id"
    t.string "file_name", null: false
    t.string "content_type", null: false
    t.binary "data"
    t.integer "byte_size", null: false
    t.integer "display_order", default: 0, null: false
    t.boolean "active", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "kind", default: "office", null: false
    t.jsonb "layout"
    t.string "questionnaire_url"
    t.string "questionnaire_version"
    t.index ["code"], name: "index_document_templates_on_code", unique: true
    t.index ["file_category_id"], name: "index_document_templates_on_file_category_id"
    t.index ["name"], name: "index_document_templates_on_name", unique: true
  end

  create_table "external_code_mappings", force: :cascade do |t|
    t.string "system_type", null: false
    t.string "kind", null: false
    t.string "local_key", null: false
    t.string "external_code", null: false
    t.string "label"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["system_type", "kind", "external_code"], name: "idx_on_system_type_kind_external_code_93947f1bc0"
    t.index ["system_type", "kind", "local_key"], name: "idx_on_system_type_kind_local_key_e8f5c57fde", unique: true
  end

  create_table "external_system_connections", force: :cascade do |t|
    t.string "system_key", null: false
    t.string "system_type"
    t.boolean "enabled", default: false, null: false
    t.string "base_url"
    t.string "username"
    t.text "password"
    t.text "inbound_token"
    t.jsonb "options", default: {}, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["system_key"], name: "index_external_system_connections_on_system_key", unique: true
  end

  create_table "extract_queries", force: :cascade do |t|
    t.string "code", null: false
    t.string "scope", null: false
    t.string "owner_id"
    t.string "owner_name"
    t.string "name", null: false
    t.jsonb "definition", default: {}, null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "tab", default: "patient", null: false
    t.index ["code"], name: "index_extract_queries_on_code", unique: true
    t.index ["scope", "owner_id"], name: "index_extract_queries_on_scope_and_owner_id"
    t.index ["tab"], name: "index_extract_queries_on_tab"
  end

  create_table "facility_settings", force: :cascade do |t|
    t.string "self_organization_fhir_id"
    t.integer "singleton_guard", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.jsonb "settings", default: {}, null: false
    t.index ["singleton_guard"], name: "index_facility_settings_on_singleton_guard", unique: true
  end

  create_table "favorite_conditions", force: :cascade do |t|
    t.string "code", null: false
    t.string "scope", null: false
    t.string "owner_id"
    t.string "owner_name"
    t.string "name", null: false
    t.jsonb "definition", default: {}, null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_favorite_conditions_on_code", unique: true
    t.index ["scope", "owner_id"], name: "index_favorite_conditions_on_scope_and_owner_id"
  end

  create_table "fhir_connection_settings", force: :cascade do |t|
    t.string "base_url"
    t.string "client_id"
    t.text "client_secret"
    t.string "token_path", default: "/oauth/token", null: false
    t.string "host_header"
    t.integer "singleton_guard", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.text "fhir_admin_token"
    t.string "public_base_url"
    t.index ["singleton_guard"], name: "index_fhir_connection_settings_on_singleton_guard", unique: true
  end

  create_table "file_categories", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.integer "display_order", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_file_categories_on_code", unique: true
    t.index ["name"], name: "index_file_categories_on_name", unique: true
  end

  create_table "form_drafts", force: :cascade do |t|
    t.string "practitioner_id", null: false
    t.string "form", null: false
    t.string "patient_id", null: false
    t.string "target_id", default: "", null: false
    t.string "target_version", default: "", null: false
    t.text "payload", null: false
    t.datetime "expires_at", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["expires_at"], name: "index_form_drafts_on_expires_at"
    t.index ["practitioner_id", "form", "patient_id", "target_id"], name: "index_form_drafts_on_owner_and_target", unique: true
  end

  create_table "home_layouts", force: :cascade do |t|
    t.string "practitioner_id", null: false
    t.jsonb "definition", default: {}, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["practitioner_id"], name: "index_home_layouts_on_practitioner_id", unique: true
  end

  create_table "incident_reports", force: :cascade do |t|
    t.date "occurred_on", null: false
    t.string "occurred_time"
    t.string "category", null: false
    t.string "subcategory"
    t.string "level", null: false
    t.string "potential_severity"
    t.string "patient_id"
    t.string "unit_ref"
    t.string "unit_name"
    t.string "place"
    t.text "summary", null: false
    t.text "response", default: "", null: false
    t.text "background", default: "", null: false
    t.jsonb "factors", default: [], null: false
    t.text "prevention", default: "", null: false
    t.string "reporter_id"
    t.string "reporter_name"
    t.string "reporter_occupation"
    t.string "status", default: "submitted", null: false
    t.text "review_note", default: "", null: false
    t.string "reviewed_by_id"
    t.string "reviewed_by_name"
    t.datetime "reviewed_at"
    t.string "external_report", default: "none", null: false
    t.date "external_reported_on"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["occurred_on"], name: "index_incident_reports_on_occurred_on"
    t.index ["patient_id"], name: "index_incident_reports_on_patient_id"
    t.index ["reporter_id"], name: "index_incident_reports_on_reporter_id"
  end

  create_table "intake_links", force: :cascade do |t|
    t.string "token_digest", null: false
    t.string "appointment_fhir_id"
    t.string "patient_fhir_id", null: false
    t.jsonb "questionnaire_urls", default: [], null: false
    t.string "birth_date"
    t.datetime "expires_at", null: false
    t.datetime "verified_at"
    t.integer "failed_attempts", default: 0, null: false
    t.datetime "revoked_at"
    t.string "created_by_id"
    t.string "created_by_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["appointment_fhir_id"], name: "index_intake_links_on_appointment_fhir_id"
    t.index ["patient_fhir_id"], name: "index_intake_links_on_patient_fhir_id"
    t.index ["token_digest"], name: "index_intake_links_on_token_digest", unique: true
  end

  create_table "intake_responses", force: :cascade do |t|
    t.bigint "intake_link_id", null: false
    t.string "questionnaire_url", null: false
    t.string "questionnaire_version"
    t.jsonb "answers", default: [], null: false
    t.datetime "submitted_at", null: false
    t.string "status", default: "pending", null: false
    t.string "imported_qr_id"
    t.string "imported_by_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["intake_link_id", "questionnaire_url"], name: "index_intake_responses_on_link_and_url"
    t.index ["status"], name: "index_intake_responses_on_status"
  end

  create_table "karte_important_days", force: :cascade do |t|
    t.string "patient_id", null: false
    t.date "day", null: false
    t.string "severity", null: false
    t.text "comment"
    t.string "set_by_id"
    t.string "set_by_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["patient_id", "day"], name: "index_karte_important_days_on_patient_id_and_day", unique: true
  end

  create_table "karte_pane_favorites", force: :cascade do |t|
    t.string "practitioner_id", null: false
    t.jsonb "menu_keys", default: [], null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["practitioner_id"], name: "index_karte_pane_favorites_on_practitioner_id", unique: true
  end

  create_table "lab_result_import_rows", force: :cascade do |t|
    t.bigint "lab_result_import_id", null: false
    t.integer "group_no", null: false
    t.integer "sequence", null: false
    t.string "patient_number"
    t.string "patient_name"
    t.date "patient_birth_date"
    t.string "patient_sex"
    t.string "setting"
    t.string "placer_order_number"
    t.string "filler_order_number"
    t.jsonb "specimen_ids", default: [], null: false
    t.string "label_number"
    t.string "specimen_material_code"
    t.string "specimen_material_name"
    t.datetime "collected_at"
    t.datetime "reported_at"
    t.string "report_status"
    t.text "report_comment"
    t.string "external_code"
    t.string "external_name"
    t.string "external_code_system"
    t.string "jlac10_code"
    t.string "jlac11_code"
    t.string "value_type"
    t.string "value"
    t.string "value_text"
    t.string "value_code_system"
    t.string "unit"
    t.string "reference_range"
    t.string "abnormal_flag"
    t.string "observation_status"
    t.datetime "observed_at"
    t.text "note"
    t.string "result_item_code"
    t.string "resolution"
    t.string "status", default: "pending", null: false
    t.string "pending_reason"
    t.jsonb "candidate_item_codes", default: [], null: false
    t.string "patient_fhir_id"
    t.string "order_fhir_id"
    t.string "report_fhir_id"
    t.datetime "registered_at"
    t.string "registered_by_practitioner_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["lab_result_import_id", "external_code"], name: "index_lab_result_import_rows_on_import_and_code"
    t.index ["lab_result_import_id", "group_no", "sequence"], name: "index_lab_result_import_rows_on_position"
    t.index ["lab_result_import_id", "status"], name: "index_lab_result_import_rows_on_import_and_status"
    t.index ["label_number"], name: "index_lab_result_import_rows_on_label_number"
    t.index ["report_fhir_id"], name: "index_lab_result_import_rows_on_report_fhir_id"
  end

  create_table "lab_result_imports", force: :cascade do |t|
    t.string "source"
    t.string "format", default: "hl7_v25", null: false
    t.string "message_type"
    t.string "encoding"
    t.string "encoding_reason"
    t.string "file_name"
    t.string "message_control_id"
    t.datetime "message_datetime"
    t.string "imported_by_login_id"
    t.string "imported_by_practitioner_id"
    t.integer "row_count", default: 0, null: false
    t.integer "skipped_count", default: 0, null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "outsource_organization_id"
    t.index ["created_at"], name: "index_lab_result_imports_on_created_at"
    t.index ["message_control_id"], name: "index_lab_result_imports_on_message_control_id"
    t.index ["source"], name: "index_lab_result_imports_on_source"
  end

  create_table "master_advisory_override_reasons", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_advisory_override_reasons_on_code", unique: true
  end

  create_table "master_advisory_rules", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.string "severity", default: "info", null: false
    t.jsonb "contexts", default: [], null: false
    t.text "expression", null: false
    t.string "message", null: false
    t.text "detail"
    t.string "basis"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.jsonb "maintenance"
    t.index ["code"], name: "index_master_advisory_rules_on_code", unique: true
  end

  create_table "master_atc_classes", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_atc_classes_on_code", unique: true
  end

  create_table "master_blood_purifiers", force: :cascade do |t|
    t.string "purifier_code", null: false
    t.string "kind", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "maker"
    t.string "model_number"
    t.string "membrane_material"
    t.decimal "membrane_area", precision: 4, scale: 2
    t.string "receipt_material_code"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["kind"], name: "index_master_blood_purifiers_on_kind"
    t.index ["purifier_code"], name: "index_master_blood_purifiers_on_purifier_code", unique: true
    t.index ["receipt_material_code"], name: "index_master_blood_purifiers_on_receipt_material_code"
  end

  create_table "master_bom_assessments", force: :cascade do |t|
    t.string "manage_no"
    t.string "category_code"
    t.string "category_name"
    t.string "assessment_code", null: false
    t.string "name", null: false
    t.string "name2"
    t.string "medis_manage_no"
    t.string "medis_name"
    t.integer "display_order"
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["assessment_code"], name: "index_master_bom_assessments_on_assessment_code", unique: true
    t.index ["category_code"], name: "index_master_bom_assessments_on_category_code"
    t.index ["search_name"], name: "index_master_bom_assessments_on_search_name", opclass: :gin_trgm_ops, using: :gin
  end

  create_table "master_bom_outcomes", force: :cascade do |t|
    t.string "manage_no"
    t.string "category_code"
    t.string "category_name"
    t.string "subcategory_code"
    t.string "subcategory_name"
    t.string "outcome_code", null: false
    t.string "outcome_name", null: false
    t.integer "display_order"
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["category_code"], name: "index_master_bom_outcomes_on_category_code"
    t.index ["outcome_code"], name: "index_master_bom_outcomes_on_outcome_code", unique: true
    t.index ["search_name"], name: "index_master_bom_outcomes_on_search_name", opclass: :gin_trgm_ops, using: :gin
  end

  create_table "master_bom_pairs", force: :cascade do |t|
    t.string "outcome_code", null: false
    t.string "assessment_code", null: false
    t.string "assessment_name"
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["outcome_code", "assessment_code"], name: "index_master_bom_pairs_on_outcome_code_and_assessment_code", unique: true
  end

  create_table "master_clinical_note_titles", force: :cascade do |t|
    t.string "title", null: false
    t.string "mode", default: "soap", null: false
    t.string "template_canonical"
    t.string "role_code"
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.jsonb "sections", default: [], null: false
  end

  create_table "master_comment_relations", force: :cascade do |t|
    t.string "change_category"
    t.string "placement_category"
    t.string "item_number"
    t.string "section"
    t.string "branch"
    t.string "procedure_code", null: false
    t.string "addition_code"
    t.string "procedure_name"
    t.string "comment_code"
    t.string "patient_state_code"
    t.string "comment_text"
    t.string "changed_on"
    t.string "abolished_on"
    t.string "condition_category"
    t.string "non_billing_reason"
    t.string "inpatient_outpatient"
    t.string "billing_count"
    t.string "publication_order"
    t.string "reserve1"
    t.string "reserve2"
    t.string "reserve3"
    t.string "reserve4"
    t.string "reserve5"
    t.string "reserve6"
    t.string "reserve7"
    t.string "reserve8"
    t.string "reserve9"
    t.string "reserve10"
    t.string "reserve11"
    t.string "reserve12"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["comment_code"], name: "index_master_comment_relations_on_comment_code"
    t.index ["procedure_code"], name: "index_master_comment_relations_on_procedure_code"
  end

  create_table "master_comments", force: :cascade do |t|
    t.string "change_category"
    t.string "master_type"
    t.string "category"
    t.string "pattern"
    t.string "serial_number"
    t.integer "name_kanji_length"
    t.string "name"
    t.integer "name_kana_length"
    t.string "name_kana"
    t.string "column_position_1"
    t.string "digits_1"
    t.string "column_position_2"
    t.string "digits_2"
    t.string "column_position_3"
    t.string "digits_3"
    t.string "column_position_4"
    t.string "digits_4"
    t.string "reserve1"
    t.string "reserve2"
    t.string "selective_flag"
    t.string "changed_on"
    t.string "abolished_on"
    t.string "comment_code", null: false
    t.string "publication_order"
    t.string "reserve3"
    t.string "reserve4"
    t.string "reserve5"
    t.string "reserve6"
    t.string "reserve7"
    t.string "reserve8"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["abolished_on"], name: "index_master_comments_on_abolished_on"
    t.index ["comment_code"], name: "index_master_comments_on_comment_code", unique: true
    t.index ["pattern"], name: "index_master_comments_on_pattern"
  end

  create_table "master_ctcae_terms", force: :cascade do |t|
    t.string "meddra_code", null: false
    t.string "soc_en"
    t.string "soc_ja"
    t.string "term_en"
    t.string "term_ja", null: false
    t.text "grade1_en"
    t.text "grade1_ja"
    t.text "grade2_en"
    t.text "grade2_ja"
    t.text "grade3_en"
    t.text "grade3_ja"
    t.text "grade4_en"
    t.text "grade4_ja"
    t.text "grade5_en"
    t.text "grade5_ja"
    t.text "definition_en"
    t.text "definition_ja"
    t.text "navigational_note_en"
    t.text "navigational_note_ja"
    t.integer "display_order"
    t.string "search_term"
    t.string "search_soc"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["meddra_code"], name: "index_master_ctcae_terms_on_meddra_code", unique: true
    t.index ["search_term"], name: "index_master_ctcae_terms_on_search_term"
    t.index ["soc_ja"], name: "index_master_ctcae_terms_on_soc_ja"
  end

  create_table "master_disease_indexes", force: :cascade do |t|
    t.string "term", null: false
    t.string "target_code", null: false
    t.string "disease_modifier_category"
    t.string "kana_kanji_category"
    t.string "synonym_category"
    t.string "variant_category"
    t.string "first_edition_category"
    t.string "language_category"
    t.string "abbreviation_category"
    t.string "search_term"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["search_term"], name: "idx_master_disease_indexes_search_term_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["search_term"], name: "index_master_disease_indexes_on_search_term"
    t.index ["target_code"], name: "index_master_disease_indexes_on_target_code"
  end

  create_table "master_diseases", force: :cascade do |t|
    t.string "change_category"
    t.string "management_number", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "adoption_category"
    t.string "exchange_code"
    t.string "icd10_2013"
    t.string "icd10_2013_secondary"
    t.string "reserve1"
    t.string "reserve2"
    t.string "receipt_code"
    t.string "abbreviated_name"
    t.string "usage_field"
    t.string "change_history_number"
    t.string "updated_on"
    t.string "transfer_management_number"
    t.string "single_use_prohibited_category"
    t.string "non_billable_category"
    t.string "reserve3"
    t.string "reserve4"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["exchange_code"], name: "index_master_diseases_on_exchange_code"
    t.index ["icd10_2013"], name: "index_master_diseases_on_icd10_2013"
    t.index ["management_number"], name: "index_master_diseases_on_management_number", unique: true
    t.index ["search_kana"], name: "idx_master_diseases_search_kana_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["search_name"], name: "idx_master_diseases_search_name_trgm", opclass: :gin_trgm_ops, using: :gin
  end

  create_table "master_dpc_ccpms", force: :cascade do |t|
    t.string "edition", null: false
    t.string "mdc6", null: false
    t.string "dpc_code", null: false
    t.string "ccpm_code", null: false
    t.string "change_category"
    t.string "valid_from"
    t.string "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition", "dpc_code"], name: "index_master_dpc_ccpms_on_edition_and_dpc_code"
  end

  create_table "master_dpc_classifications", force: :cascade do |t|
    t.string "edition", null: false
    t.string "code", null: false
    t.string "level", null: false
    t.string "name", null: false
    t.string "change_category"
    t.string "valid_from"
    t.string "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition", "code"], name: "index_master_dpc_classifications_on_edition_and_code"
  end

  create_table "master_dpc_comorbidities", force: :cascade do |t|
    t.string "edition", null: false
    t.string "mdc6", null: false
    t.string "code_value", null: false
    t.string "flag", null: false
    t.string "icd10", null: false
    t.string "match_type", null: false
    t.string "icd_pattern", null: false
    t.string "icd_name"
    t.string "change_category"
    t.string "valid_from"
    t.string "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition", "mdc6"], name: "index_master_dpc_comorbidities_on_edition_and_mdc6"
  end

  create_table "master_dpc_conditions", force: :cascade do |t|
    t.string "edition", null: false
    t.string "mdc6", null: false
    t.string "sheet", null: false
    t.string "condition_kind"
    t.string "condition_name"
    t.string "code_value"
    t.string "flag"
    t.string "category"
    t.string "category_name"
    t.jsonb "ranges", default: [], null: false
    t.jsonb "options", default: [], null: false
    t.string "change_category"
    t.string "valid_from"
    t.string "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition", "mdc6"], name: "index_master_dpc_conditions_on_edition_and_mdc6"
  end

  create_table "master_dpc_conversions", force: :cascade do |t|
    t.string "edition", null: false
    t.integer "serial"
    t.string "dpc_code", null: false
    t.string "mdc6", null: false
    t.boolean "bundled", null: false
    t.jsonb "branch_values", default: {}, null: false
    t.string "change_category"
    t.string "valid_from"
    t.string "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition", "mdc6"], name: "index_master_dpc_conversions_on_edition_and_mdc6"
  end

  create_table "master_dpc_dummy_codes", force: :cascade do |t|
    t.string "edition", null: false
    t.string "code", null: false
    t.string "name", null: false
    t.string "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition", "code"], name: "index_master_dpc_dummy_codes_on_edition_and_code"
  end

  create_table "master_dpc_editions", force: :cascade do |t|
    t.string "edition", null: false
    t.string "source_filename"
    t.jsonb "counts", default: {}, null: false
    t.datetime "imported_at", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition"], name: "index_master_dpc_editions_on_edition", unique: true
  end

  create_table "master_dpc_fee_for_service_codes", force: :cascade do |t|
    t.string "edition", null: false
    t.string "kind", null: false
    t.string "category"
    t.string "code"
    t.text "name"
    t.string "change_category"
    t.string "valid_from"
    t.string "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition", "kind"], name: "index_master_dpc_fee_for_service_codes_on_edition_and_kind"
  end

  create_table "master_dpc_icd_codes", force: :cascade do |t|
    t.string "mdc6", null: false
    t.string "icd10", null: false
    t.string "match_type", null: false
    t.string "icd_pattern", null: false
    t.string "icd_name"
    t.string "valid_from"
    t.string "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "edition"
    t.string "change_category"
    t.index ["edition", "icd10"], name: "index_master_dpc_icd_codes_on_edition_and_icd10"
    t.index ["icd10"], name: "index_master_dpc_icd_codes_on_icd10"
    t.index ["mdc6"], name: "index_master_dpc_icd_codes_on_mdc6"
  end

  create_table "master_dpc_points", force: :cascade do |t|
    t.string "edition", null: false
    t.integer "serial"
    t.string "dpc_code", null: false
    t.string "disease_name"
    t.string "surgery_name"
    t.string "proc1_name"
    t.string "proc2_name"
    t.string "comorbidity_name"
    t.string "severity_name"
    t.integer "days1"
    t.integer "days2"
    t.integer "days3"
    t.integer "points1"
    t.integer "points2"
    t.integer "points3"
    t.string "change_category"
    t.string "valid_from"
    t.string "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition", "dpc_code"], name: "index_master_dpc_points_on_edition_and_dpc_code"
  end

  create_table "master_dpc_procedures", force: :cascade do |t|
    t.string "edition", null: false
    t.string "mdc6", null: false
    t.integer "kind", null: false
    t.string "flag", null: false
    t.string "code_value", null: false
    t.string "surgery_condition"
    t.jsonb "codes", default: [], null: false
    t.jsonb "names", default: [], null: false
    t.string "change_category"
    t.string "valid_from"
    t.string "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition", "mdc6", "kind"], name: "index_master_dpc_procedures_on_edition_and_mdc6_and_kind"
  end

  create_table "master_dpc_stem7_codes", force: :cascade do |t|
    t.string "k_code", null: false
    t.string "k_code_source", null: false
    t.string "surgery_name"
    t.string "stem7", null: false
    t.string "note"
    t.integer "display_order", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["k_code"], name: "index_master_dpc_stem7_codes_on_k_code"
  end

  create_table "master_dpc_surgeries", force: :cascade do |t|
    t.string "edition", null: false
    t.string "mdc6", null: false
    t.string "flag", null: false
    t.string "code_value", null: false
    t.jsonb "codes", default: [], null: false
    t.jsonb "names", default: [], null: false
    t.string "change_category"
    t.string "valid_from"
    t.string "valid_to"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["edition", "mdc6"], name: "index_master_dpc_surgeries_on_edition_and_mdc6"
  end

  create_table "master_drug_disease_rules", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "disease_code", null: false
    t.string "disease_name", null: false
    t.string "severity", null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code", "disease_code"], name: "index_master_drug_disease_rules_on_code_and_disease_code", unique: true
  end

  create_table "master_drug_dose_rules", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "dosage_form"
    t.integer "age_from"
    t.integer "age_to"
    t.string "renal_index"
    t.decimal "renal_below", precision: 8, scale: 2
    t.decimal "max_single_dose", precision: 12, scale: 4
    t.decimal "max_daily_dose", precision: 12, scale: 4
    t.string "dose_unit"
    t.boolean "per_kg", default: false, null: false
    t.string "severity", null: false
    t.text "message"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.decimal "max_cumulative_dose", precision: 12, scale: 4
    t.boolean "cumulative_per_bsa", default: false, null: false
    t.integer "max_days"
    t.decimal "max_rate", precision: 12, scale: 4
    t.decimal "max_concentration", precision: 12, scale: 4
    t.string "concentration_per"
    t.index ["code"], name: "index_master_drug_dose_rules_on_code"
  end

  create_table "master_drug_groups", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.jsonb "members", default: [], null: false
    t.jsonb "excludes", default: [], null: false
    t.text "note"
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "allergy_check", default: "none", null: false
    t.jsonb "allergy_cross_groups", default: [], null: false
    t.index ["code"], name: "index_master_drug_groups_on_code", unique: true
  end

  create_table "master_drug_incompatibilities", force: :cascade do |t|
    t.string "code_a", null: false
    t.string "name_a", null: false
    t.string "code_b", null: false
    t.string "name_b", null: false
    t.string "severity", null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code_a", "code_b"], name: "index_master_drug_incompatibilities_on_code_a_and_code_b", unique: true
    t.index ["code_b"], name: "index_master_drug_incompatibilities_on_code_b"
  end

  create_table "master_drug_interactions", force: :cascade do |t|
    t.string "code_a", null: false
    t.string "name_a", null: false
    t.string "code_b", null: false
    t.string "name_b", null: false
    t.string "severity", null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code_a", "code_b"], name: "index_master_drug_interactions_on_code_a_and_code_b", unique: true
    t.index ["code_b"], name: "index_master_drug_interactions_on_code_b"
  end

  create_table "master_drug_route_rules", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "routes", default: [], null: false, array: true
    t.string "severity", null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code", "severity"], name: "index_master_drug_route_rules_on_code_and_severity", unique: true
  end

  create_table "master_endoscopy_dataset_details", force: :cascade do |t|
    t.string "dataset_code", null: false
    t.string "detail_type", null: false
    t.string "code", null: false
    t.decimal "default_quantity", precision: 10, scale: 2
    t.string "route_code"
    t.integer "display_order"
    t.boolean "default_selected", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["dataset_code", "detail_type", "code"], name: "index_endoscopy_dataset_details_on_dataset_type_code", unique: true
    t.index ["dataset_code"], name: "index_master_endoscopy_dataset_details_on_dataset_code"
  end

  create_table "master_endoscopy_datasets", force: :cascade do |t|
    t.string "dataset_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["dataset_code"], name: "index_master_endoscopy_datasets_on_dataset_code", unique: true
  end

  create_table "master_endoscopy_exam_types", force: :cascade do |t|
    t.string "exam_type_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.string "jed_exam_category"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_short_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["exam_type_code"], name: "index_master_endoscopy_exam_types_on_exam_type_code", unique: true
    t.index ["jed_exam_category"], name: "index_master_endoscopy_exam_types_on_jed_exam_category"
    t.index ["search_name"], name: "index_master_endoscopy_exam_types_on_search_name"
  end

  create_table "master_endoscopy_item_layout_cells", force: :cascade do |t|
    t.integer "layout_id", null: false
    t.integer "grid_row", null: false
    t.integer "grid_column", null: false
    t.string "cell_type", default: "item", null: false
    t.string "item_code"
    t.string "display_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["item_code"], name: "index_master_endoscopy_item_layout_cells_on_item_code"
    t.index ["layout_id", "grid_row", "grid_column"], name: "index_endoscopy_layout_cells_on_layout_and_position", unique: true
  end

  create_table "master_endoscopy_item_layouts", force: :cascade do |t|
    t.string "name", null: false
    t.integer "row_count", default: 10, null: false
    t.integer "column_count", default: 5, null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["name"], name: "index_master_endoscopy_item_layouts_on_name", unique: true
  end

  create_table "master_endoscopy_items", force: :cascade do |t|
    t.string "item_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.string "kind", default: "single", null: false
    t.string "exam_type_code"
    t.date "valid_from"
    t.date "valid_to"
    t.string "receipt_code"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_short_name"
    t.string "search_kana"
    t.string "purpose_template_canonical"
    t.string "remarks_template_canonical"
    t.boolean "groupable", default: true, null: false
    t.string "dataset_code"
    t.boolean "requires_perform_input", default: true, null: false
    t.boolean "requires_appointment", default: false, null: false
    t.integer "duration_minutes"
    t.string "appointment_schedule_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "report_findings_template_canonical"
    t.index ["dataset_code"], name: "index_master_endoscopy_items_on_dataset_code"
    t.index ["exam_type_code"], name: "index_master_endoscopy_items_on_exam_type_code"
    t.index ["groupable"], name: "index_master_endoscopy_items_on_groupable"
    t.index ["item_code"], name: "index_master_endoscopy_items_on_item_code", unique: true
    t.index ["kind"], name: "index_master_endoscopy_items_on_kind"
  end

  create_table "master_endoscopy_set_items", force: :cascade do |t|
    t.string "set_item_code", null: false
    t.string "member_item_code", null: false
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["member_item_code"], name: "index_master_endoscopy_set_items_on_member_item_code"
    t.index ["set_item_code", "member_item_code"], name: "index_endoscopy_set_items_on_set_and_member", unique: true
  end

  create_table "master_formulary_entries", force: :cascade do |t|
    t.bigint "formulary_group_id", null: false
    t.string "medicine_code", null: false
    t.integer "rank", null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["formulary_group_id", "medicine_code"], name: "idx_on_formulary_group_id_medicine_code_79c03141a3", unique: true
    t.index ["formulary_group_id"], name: "index_master_formulary_entries_on_formulary_group_id"
    t.index ["medicine_code"], name: "index_master_formulary_entries_on_medicine_code"
  end

  create_table "master_formulary_groups", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "yakko_codes", default: [], null: false, array: true
    t.string "dosage_form"
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_formulary_groups_on_code", unique: true
    t.index ["yakko_codes"], name: "index_master_formulary_groups_on_yakko_codes", using: :gin
  end

  create_table "master_holidays", force: :cascade do |t|
    t.date "holiday_date", null: false
    t.string "name", null: false
    t.string "kind", default: "national", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["holiday_date"], name: "index_master_holidays_on_holiday_date", unique: true
  end

  create_table "master_hot_codes", force: :cascade do |t|
    t.string "hot_code", null: false
    t.string "hot7_code"
    t.string "company_identification_number"
    t.string "dispensing_number"
    t.string "logistics_number"
    t.string "jan_code"
    t.string "yakka_code"
    t.string "individual_medicine_code"
    t.string "receipt_code_1"
    t.string "receipt_code_2"
    t.string "notification_name"
    t.string "sales_name"
    t.string "receipt_medicine_name"
    t.string "standard_unit"
    t.string "package_form"
    t.decimal "package_unit_quantity", precision: 12, scale: 3
    t.string "package_unit_unit"
    t.decimal "package_total_quantity", precision: 12, scale: 3
    t.string "package_total_unit"
    t.string "category"
    t.string "manufacturer"
    t.string "distributor"
    t.string "update_category"
    t.string "updated_on"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["hot7_code"], name: "index_master_hot_codes_on_hot7_code"
    t.index ["hot_code"], name: "index_master_hot_codes_on_hot_code"
    t.index ["individual_medicine_code"], name: "index_master_hot_codes_on_individual_medicine_code"
    t.index ["jan_code"], name: "index_master_hot_codes_on_jan_code"
    t.index ["receipt_code_1"], name: "index_master_hot_codes_on_receipt_code_1"
    t.index ["sales_name"], name: "idx_master_hot_codes_sales_name_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["sales_name"], name: "index_master_hot_codes_on_sales_name"
    t.index ["yakka_code"], name: "index_master_hot_codes_on_yakka_code"
  end

  create_table "master_implant_products", force: :cascade do |t|
    t.string "gtin", null: false
    t.string "name", null: false
    t.string "manufacturer"
    t.string "model_number"
    t.string "implant_type_code"
    t.string "mri_safety"
    t.string "mri_condition"
    t.string "material_code"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["gtin"], name: "index_master_implant_products_on_gtin", unique: true
  end

  create_table "master_implant_types", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "kind", null: false
    t.string "default_mri_safety"
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "jmdn_codes"
    t.index ["code"], name: "index_master_implant_types_on_code", unique: true
  end

  create_table "master_import_files", force: :cascade do |t|
    t.string "master", null: false
    t.string "filename", null: false
    t.date "file_date", null: false
    t.date "edition", null: false
    t.jsonb "counts", default: {}, null: false
    t.datetime "imported_at", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["master", "edition", "file_date"], name: "index_master_import_files_on_master_and_edition_and_file_date"
  end

  create_table "master_insulin_scale_sets", force: :cascade do |t|
    t.string "name", null: false
    t.string "kind", null: false
    t.jsonb "rows", default: [], null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
  end

  create_table "master_jfagy_allergens", force: :cascade do |t|
    t.string "display_seq"
    t.string "jfagy_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "name_en"
    t.string "level"
    t.string "main_flag"
    t.string "guideline"
    t.string "cxg_category"
    t.string "record_date"
    t.string "end_date"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["jfagy_code"], name: "index_master_jfagy_allergens_on_jfagy_code", unique: true
    t.index ["search_kana"], name: "index_master_jfagy_allergens_on_search_kana"
    t.index ["search_name"], name: "index_master_jfagy_allergens_on_search_name"
  end

  create_table "master_jfagy_drugs", force: :cascade do |t|
    t.string "jfagy_code", null: false
    t.string "name", null: false
    t.string "record_date"
    t.string "end_date"
    t.string "change_category"
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["jfagy_code"], name: "index_master_jfagy_drugs_on_jfagy_code", unique: true
    t.index ["search_name"], name: "index_master_jfagy_drugs_on_search_name"
  end

  create_table "master_jlac_items", force: :cascade do |t|
    t.string "category_name"
    t.string "reserve_category_name"
    t.string "emergency_flag"
    t.string "lifestyle_disease_flag"
    t.string "data_category"
    t.string "major_item"
    t.string "fhir_item_name"
    t.string "fhir_identifier"
    t.string "abbreviation"
    t.string "sales_name"
    t.string "jlac11_specimen"
    t.string "jlac11_method"
    t.string "jlac11_code", null: false
    t.string "display_unit"
    t.string "display_unit2"
    t.string "xml_unit"
    t.string "xml_unit2"
    t.string "jlac10_specimen"
    t.string "jlac10_method"
    t.string "jlac10_code"
    t.string "reference_lower_flag"
    t.string "reference_upper_flag"
    t.string "reference_judgment_flag"
    t.string "data_type"
    t.string "value_lower_limit"
    t.string "value_upper_limit"
    t.string "numeric_format"
    t.string "code_value_list"
    t.string "code_oid"
    t.string "display_order"
    t.string "start_date"
    t.string "end_date"
    t.string "search_name"
    t.string "search_abbreviation"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "search_major_item"
    t.index ["fhir_item_name"], name: "index_master_jlac_items_on_fhir_item_name"
    t.index ["jlac10_code"], name: "index_master_jlac_items_on_jlac10_code"
    t.index ["jlac11_code"], name: "index_master_jlac_items_on_jlac11_code", unique: true
  end

  create_table "master_lab_containers", force: :cascade do |t|
    t.string "container_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "cap_color"
    t.string "additive"
    t.string "capacity"
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["container_code"], name: "index_master_lab_containers_on_container_code", unique: true
  end

  create_table "master_lab_order_item_layout_cells", force: :cascade do |t|
    t.integer "layout_id", null: false
    t.integer "grid_row", null: false
    t.integer "grid_column", null: false
    t.string "cell_type", default: "item", null: false
    t.string "order_item_code"
    t.string "display_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["layout_id", "grid_row", "grid_column"], name: "index_lab_layout_cells_on_layout_and_position", unique: true
    t.index ["order_item_code"], name: "index_master_lab_order_item_layout_cells_on_order_item_code"
  end

  create_table "master_lab_order_item_layouts", force: :cascade do |t|
    t.string "name", null: false
    t.integer "row_count", default: 10, null: false
    t.integer "column_count", default: 5, null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["name"], name: "index_master_lab_order_item_layouts_on_name", unique: true
  end

  create_table "master_lab_order_item_results", force: :cascade do |t|
    t.string "order_item_code", null: false
    t.string "result_item_code", null: false
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["order_item_code", "result_item_code"], name: "index_lab_order_item_results_on_order_and_result", unique: true
    t.index ["result_item_code"], name: "index_master_lab_order_item_results_on_result_item_code"
  end

  create_table "master_lab_order_items", force: :cascade do |t|
    t.string "order_item_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.string "category"
    t.string "specimen_code"
    t.string "container_code"
    t.string "kind", default: "single", null: false
    t.string "jlac_code"
    t.string "jlac_code_system"
    t.date "valid_from"
    t.date "valid_to"
    t.string "execution_type"
    t.string "receipt_code"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_short_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "outsource_organization_id"
    t.index ["jlac_code"], name: "index_master_lab_order_items_on_jlac_code"
    t.index ["kind"], name: "index_master_lab_order_items_on_kind"
    t.index ["order_item_code"], name: "index_master_lab_order_items_on_order_item_code", unique: true
  end

  create_table "master_lab_panel_items", force: :cascade do |t|
    t.string "panel_item_code", null: false
    t.string "member_item_code", null: false
    t.integer "display_order"
    t.string "member_type", default: "required", null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["member_item_code"], name: "index_master_lab_panel_items_on_member_item_code"
    t.index ["panel_item_code", "member_item_code"], name: "index_lab_panel_items_on_panel_and_member", unique: true
  end

  create_table "master_lab_reference_ranges", force: :cascade do |t|
    t.string "result_item_code", null: false
    t.string "sex"
    t.integer "age_from"
    t.integer "age_to"
    t.decimal "lower_limit", precision: 12, scale: 3
    t.decimal "upper_limit", precision: 12, scale: 3
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.decimal "panic_lower", precision: 12, scale: 3
    t.decimal "panic_upper", precision: 12, scale: 3
    t.index ["result_item_code"], name: "index_master_lab_reference_ranges_on_result_item_code"
  end

  create_table "master_lab_result_items", force: :cascade do |t|
    t.string "result_item_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.string "category"
    t.string "specimen_code"
    t.string "data_type", default: "PQ", null: false
    t.string "display_unit"
    t.string "ucum_unit"
    t.string "code_value_list"
    t.string "value_code_system"
    t.integer "decimal_places"
    t.string "jlac11_code"
    t.string "jlac10_code"
    t.string "loinc_code"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_short_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "method_name"
    t.index ["jlac10_code"], name: "index_master_lab_result_items_on_jlac10_code"
    t.index ["jlac11_code"], name: "index_master_lab_result_items_on_jlac11_code"
    t.index ["result_item_code"], name: "index_master_lab_result_items_on_result_item_code", unique: true
  end

  create_table "master_lab_specimens", force: :cascade do |t|
    t.string "specimen_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "category"
    t.string "parent_specimen_code"
    t.boolean "recommended", default: false, null: false
    t.string "jlac10_specimen_code"
    t.string "default_container_code"
    t.integer "display_order"
    t.string "name_kana"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["parent_specimen_code"], name: "index_master_lab_specimens_on_parent_specimen_code"
    t.index ["specimen_code"], name: "index_master_lab_specimens_on_specimen_code", unique: true
  end

  create_table "master_line_drain_types", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "kind", null: false
    t.integer "warn_days"
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_line_drain_types_on_code", unique: true
  end

  create_table "master_management_fee_items", force: :cascade do |t|
    t.string "item_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "receipt_code", null: false
    t.jsonb "addition_codes", default: [], null: false
    t.boolean "inpatient", default: true, null: false
    t.boolean "outpatient", default: true, null: false
    t.integer "monthly_limit"
    t.boolean "active", default: true, null: false
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.jsonb "document_template_codes", default: [], null: false
    t.integer "document_interval_months"
    t.index ["item_code"], name: "index_master_management_fee_items_on_item_code", unique: true
    t.index ["receipt_code"], name: "index_master_management_fee_items_on_receipt_code"
  end

  create_table "master_meal_categories", force: :cascade do |t|
    t.string "category_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "nutrition_form", default: "oral_diet", null: false
    t.index ["category_code"], name: "index_master_meal_categories_on_category_code", unique: true
  end

  create_table "master_meal_diets", force: :cascade do |t|
    t.string "item_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.boolean "is_fasting", default: false, null: false
    t.string "category_code"
    t.decimal "energy_kcal", precision: 7, scale: 1
    t.decimal "protein_g", precision: 6, scale: 1
    t.decimal "fat_g", precision: 6, scale: 1
    t.decimal "carbohydrate_g", precision: 6, scale: 1
    t.decimal "water_ml", precision: 7, scale: 1
    t.decimal "salt_g", precision: 5, scale: 1
    t.text "indication"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "receipt_meal_class", default: "general", null: false
    t.index ["category_code"], name: "index_master_meal_diets_on_category_code"
    t.index ["item_code"], name: "index_master_meal_diets_on_item_code", unique: true
  end

  create_table "master_meal_items", force: :cascade do |t|
    t.string "item_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "kind", default: "staple", null: false
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["item_code"], name: "index_master_meal_items_on_item_code", unique: true
    t.index ["kind"], name: "index_master_meal_items_on_kind"
  end

  create_table "master_meal_patterns", force: :cascade do |t|
    t.string "pattern_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.jsonb "steps", default: [], null: false
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["pattern_code"], name: "index_master_meal_patterns_on_pattern_code", unique: true
  end

  create_table "master_medical_device_codes", primary_key: ["gtin", "list_number"], force: :cascade do |t|
    t.string "gtin", null: false
    t.integer "list_number", limit: 2, null: false
    t.string "name", null: false
    t.string "manufacturer"
    t.string "jmdn_code"
    t.string "material_codes", default: [], null: false, array: true
    t.date "confirmed_on"
  end

  create_table "master_medical_materials", force: :cascade do |t|
    t.string "change_category"
    t.string "master_type"
    t.string "material_code", null: false
    t.integer "name_kanji_length"
    t.string "name"
    t.integer "name_kana_length"
    t.string "name_kana"
    t.string "unit_code"
    t.integer "unit_name_length"
    t.string "unit_name"
    t.string "price_type"
    t.decimal "price", precision: 13, scale: 2
    t.string "reserve1"
    t.string "age_addition_category"
    t.string "lower_age_limit"
    t.string "upper_age_limit"
    t.string "reserve2"
    t.string "reserve3"
    t.string "name_change_flag"
    t.string "kana_change_flag"
    t.string "oxygen_category"
    t.string "material_category"
    t.string "price_cap_flag"
    t.string "price_cap_points"
    t.string "reserve4"
    t.string "publication_order"
    t.string "abolition_related_code"
    t.string "changed_on"
    t.string "transitional_measure_on"
    t.string "abolished_on"
    t.string "notification_table_number"
    t.string "notification_section_number"
    t.string "dpc_category"
    t.string "reserve5"
    t.string "reserve6"
    t.string "reserve7"
    t.string "basic_name"
    t.string "remanufactured_single_use_device"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "search_basic_name"
    t.date "valid_from", null: false
    t.date "valid_to"
    t.index ["abolished_on"], name: "index_master_medical_materials_on_abolished_on"
    t.index ["material_code", "valid_from"], name: "index_master_medical_materials_on_code_and_valid_from", unique: true
    t.index ["name"], name: "index_master_medical_materials_on_name"
  end

  create_table "master_medical_procedures", force: :cascade do |t|
    t.string "change_category"
    t.string "master_type"
    t.string "procedure_code", null: false
    t.integer "name_kanji_length"
    t.string "name"
    t.integer "name_kana_length"
    t.string "name_kana"
    t.string "data_standard_code"
    t.integer "data_standard_name_length"
    t.string "data_standard_name"
    t.string "point_type"
    t.decimal "points", precision: 10, scale: 2
    t.string "inpatient_outpatient_category"
    t.string "elderly_category"
    t.string "point_column_outpatient"
    t.string "bundled_test"
    t.string "reserve1"
    t.string "dpc_category"
    t.string "hospital_clinic_category"
    t.string "image_surgery_support_category"
    t.string "medical_observation_act_category"
    t.string "nursing_addition"
    t.string "anesthesia_category"
    t.string "reserve2"
    t.string "disease_relation_category"
    t.string "reserve3"
    t.string "actual_days"
    t.string "days_or_times"
    t.string "medicine_relation_category"
    t.string "increment_calc_type"
    t.string "increment_lower_limit"
    t.string "increment_upper_limit"
    t.string "increment_value"
    t.decimal "increment_points", precision: 10, scale: 2
    t.string "increment_error_handling"
    t.string "max_times"
    t.string "max_times_error_handling"
    t.string "note_addition_code"
    t.string "note_addition_serial"
    t.string "general_rule_age"
    t.string "lower_age_limit"
    t.string "upper_age_limit"
    t.string "time_addition_category"
    t.string "standard_conformity_category"
    t.string "target_facility_standard"
    t.string "treatment_infant_addition_category"
    t.string "very_low_birth_weight_addition_category"
    t.string "admission_fee_reduction_target"
    t.string "donor_aggregation_category"
    t.string "test_judgment_category"
    t.string "test_judgment_group_category"
    t.string "degression_target_category"
    t.string "spinal_evoked_potential_addition_category"
    t.string "neck_dissection_addition_category"
    t.string "auto_suture_addition_category"
    t.string "outpatient_management_addition_category"
    t.string "reserve4"
    t.string "reserve5"
    t.string "name_change_flag"
    t.string "kana_change_flag"
    t.string "lab_test_comment"
    t.string "general_rule_addition_target_category"
    t.string "bundled_degression_category"
    t.string "endoscopic_ultrasound_addition_category"
    t.string "reserve6"
    t.string "point_column_inpatient"
    t.string "auto_anastomosis_addition_category"
    t.string "notification_category_1"
    t.string "notification_category_2"
    t.string "regional_addition"
    t.string "bed_count_category"
    t.string "facility_standard_code_1"
    t.string "facility_standard_code_2"
    t.string "facility_standard_code_3"
    t.string "facility_standard_code_4"
    t.string "facility_standard_code_5"
    t.string "facility_standard_code_6"
    t.string "facility_standard_code_7"
    t.string "facility_standard_code_8"
    t.string "facility_standard_code_9"
    t.string "facility_standard_code_10"
    t.string "ultrasonic_coagulation_addition_category"
    t.string "short_stay_surgery"
    t.string "dental_category"
    t.string "code_table_number_alpha"
    t.string "notification_number_alpha"
    t.string "changed_on"
    t.string "abolished_on"
    t.string "publication_order"
    t.string "code_table_chapter"
    t.string "code_table_part"
    t.string "code_table_section"
    t.string "code_table_branch"
    t.string "code_table_item"
    t.string "notification_chapter"
    t.string "notification_part"
    t.string "notification_section"
    t.string "notification_branch"
    t.string "notification_item"
    t.string "age_addition_lower_age_1"
    t.string "age_addition_upper_age_1"
    t.string "age_addition_procedure_code_1"
    t.string "age_addition_lower_age_2"
    t.string "age_addition_upper_age_2"
    t.string "age_addition_procedure_code_2"
    t.string "age_addition_lower_age_3"
    t.string "age_addition_upper_age_3"
    t.string "age_addition_procedure_code_3"
    t.string "age_addition_lower_age_4"
    t.string "age_addition_upper_age_4"
    t.string "age_addition_procedure_code_4"
    t.string "reserve7"
    t.string "basic_name"
    t.string "sinus_endoscope_addition"
    t.string "sinus_bone_tissue_resection_addition"
    t.string "long_anesthesia_management_addition"
    t.string "point_table_section_number"
    t.string "monitoring_addition"
    t.string "cryopreserved_tissue_addition"
    t.string "malignant_tumor_pathology_addition"
    t.string "external_fixator_addition"
    t.string "ultrasonic_cutting_addition"
    t.string "laa_closure_addition"
    t.string "outpatient_infection_control_addition"
    t.string "ent_infant_treatment_addition"
    t.string "ent_pediatric_antimicrobial_addition"
    t.string "npwt_device_addition"
    t.string "nursing_staff_treatment_improvement"
    t.string "outpatient_home_base_up_1"
    t.string "outpatient_home_base_up_2"
    t.string "remanufactured_single_use_device_addition"
    t.string "price_response_category"
    t.string "price_response_group_category"
    t.string "organ_transplant_system_addition"
    t.string "endoscopic_surgery_support_device_addition"
    t.string "remote_e_prescription_addition"
    t.string "surgical_care_special_addition"
    t.string "reserve8"
    t.string "reserve9"
    t.string "reserve10"
    t.string "reserve11"
    t.string "reserve12"
    t.string "reserve13"
    t.string "reserve14"
    t.string "reserve15"
    t.string "reserve16"
    t.string "reserve17"
    t.string "reserve18"
    t.string "reserve19"
    t.string "reserve20"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.date "valid_from", null: false
    t.date "valid_to"
    t.index ["abolished_on"], name: "index_master_medical_procedures_on_abolished_on"
    t.index ["code_table_number_alpha"], name: "index_master_medical_procedures_on_code_table_number_alpha"
    t.index ["name"], name: "index_master_medical_procedures_on_name"
    t.index ["procedure_code", "valid_from"], name: "index_master_medical_procedures_on_code_and_valid_from", unique: true
    t.index ["publication_order"], name: "index_master_medical_procedures_on_publication_order"
    t.index ["search_kana"], name: "idx_master_medical_procedures_search_kana_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["search_name"], name: "idx_master_medical_procedures_search_name_trgm", opclass: :gin_trgm_ops, using: :gin
  end

  create_table "master_medicine_attributes", force: :cascade do |t|
    t.string "medicine_code", null: false
    t.jsonb "settings", default: {}, null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["medicine_code"], name: "index_master_medicine_attributes_on_medicine_code", unique: true
  end

  create_table "master_medicine_dose_conversions", force: :cascade do |t|
    t.string "medicine_code", null: false
    t.string "from_unit", null: false
    t.decimal "factor", precision: 20, scale: 10, null: false
    t.string "to_unit", null: false
    t.string "source", null: false
    t.boolean "needs_review", default: false, null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "kind", null: false
    t.index ["medicine_code", "from_unit"], name: "index_medicine_dose_conversions_on_code_and_from_unit", unique: true
    t.index ["medicine_code", "kind"], name: "index_medicine_dose_conversions_on_code_and_kind"
    t.index ["needs_review"], name: "index_master_medicine_dose_conversions_on_needs_review"
  end

  create_table "master_medicine_ingredients", force: :cascade do |t|
    t.string "code_prefix", null: false
    t.bigint "ingredient_id", null: false
    t.string "name", null: false
    t.string "name_ja"
    t.string "rxcui"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "atc_codes", default: "", null: false
    t.decimal "amount", precision: 16, scale: 6
    t.string "amount_unit"
    t.index ["code_prefix", "ingredient_id"], name: "idx_on_code_prefix_ingredient_id_79246bd9fc", unique: true
    t.index ["ingredient_id"], name: "index_master_medicine_ingredients_on_ingredient_id"
  end

  create_table "master_medicine_types", force: :cascade do |t|
    t.string "code", null: false
    t.string "name"
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_medicine_types_on_code", unique: true
    t.index ["search_name"], name: "idx_master_medicine_types_search_name_trgm", opclass: :gin_trgm_ops, using: :gin
  end

  create_table "master_medicine_usages", force: :cascade do |t|
    t.string "usage_code", null: false
    t.string "basic_usage_category_code"
    t.string "basic_usage_category"
    t.string "detailed_usage_category_code"
    t.string "detailed_usage_category"
    t.string "timing_category_code"
    t.string "timing_category"
    t.string "usage_name"
    t.string "standard_usage_number"
    t.string "start_date"
    t.string "end_date"
    t.string "usage_code_category"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "search_name"
    t.index ["usage_code"], name: "index_master_medicine_usages_on_usage_code", unique: true
    t.index ["usage_name"], name: "index_master_medicine_usages_on_usage_name"
  end

  create_table "master_medicines", force: :cascade do |t|
    t.string "change_category"
    t.string "master_type"
    t.string "medicine_code", null: false
    t.integer "name_kanji_length"
    t.string "name"
    t.integer "name_kana_length"
    t.string "name_kana"
    t.string "unit_code"
    t.integer "unit_name_length"
    t.string "unit_name"
    t.string "price_type"
    t.decimal "price", precision: 13, scale: 2
    t.string "reserve1"
    t.string "narcotic_category"
    t.string "nerve_destruction_flag"
    t.string "biological_product_flag"
    t.string "generic_flag"
    t.string "reserve2"
    t.string "dental_specific_flag"
    t.string "contrast_medium_category"
    t.string "injection_volume"
    t.string "listing_method_category"
    t.string "brand_name_related_code"
    t.string "old_price_type"
    t.decimal "old_price", precision: 13, scale: 2
    t.string "name_change_flag"
    t.string "kana_change_flag"
    t.string "dosage_form"
    t.string "reserve3"
    t.string "changed_on"
    t.string "abolished_on"
    t.string "yakka_code"
    t.string "publication_order"
    t.string "transitional_measure_on"
    t.string "basic_name"
    t.string "listed_on"
    t.string "generic_name_code"
    t.string "generic_name_description"
    t.string "generic_name_addition_category"
    t.string "anti_hiv_flag"
    t.string "long_term_listed_related_code"
    t.string "selective_treatment_category"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "search_name"
    t.string "search_kana"
    t.string "search_generic"
    t.date "valid_from", null: false
    t.date "valid_to"
    t.index ["generic_name_code"], name: "index_master_medicines_on_generic_name_code"
    t.index ["medicine_code", "valid_from"], name: "index_master_medicines_on_code_and_valid_from", unique: true
    t.index ["name"], name: "index_master_medicines_on_name"
    t.index ["search_generic"], name: "idx_master_medicines_search_generic_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["search_kana"], name: "idx_master_medicines_search_kana_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["search_name"], name: "idx_master_medicines_search_name_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["yakka_code"], name: "index_master_medicines_on_yakka_code"
  end

  create_table "master_micro_antimicrobials", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "abbreviation"
    t.string "brand_name"
    t.string "category"
    t.boolean "frequent", default: false, null: false
    t.string "source", default: "official", null: false
    t.integer "display_order"
    t.string "search_name"
    t.string "search_abbreviation"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_micro_antimicrobials_on_code", unique: true
    t.index ["search_abbreviation"], name: "index_master_micro_antimicrobials_on_search_abbreviation"
    t.index ["search_name"], name: "index_master_micro_antimicrobials_on_search_name"
  end

  create_table "master_micro_collection_methods", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_micro_collection_methods_on_code", unique: true
  end

  create_table "master_micro_collection_sites", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.boolean "laterality_applicable", default: false, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_micro_collection_sites_on_code", unique: true
  end

  create_table "master_micro_order_items", force: :cascade do |t|
    t.string "item_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.integer "display_order"
    t.date "valid_from"
    t.date "valid_to"
    t.string "receipt_code"
    t.string "note"
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.boolean "separate_container", default: false, null: false
    t.string "billing_method"
    t.index ["item_code"], name: "index_master_micro_order_items_on_item_code", unique: true
  end

  create_table "master_micro_organisms", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.boolean "frequent", default: false, null: false
    t.string "source", default: "official", null: false
    t.integer "display_order"
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_micro_organisms_on_code", unique: true
    t.index ["search_name"], name: "index_master_micro_organisms_on_search_name"
  end

  create_table "master_micro_specimen_types", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "category"
    t.string "source", default: "official", null: false
    t.integer "display_order"
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "culture_receipt_code"
    t.index ["code"], name: "index_master_micro_specimen_types_on_code", unique: true
    t.index ["search_name"], name: "index_master_micro_specimen_types_on_search_name"
  end

  create_table "master_micro_susceptibility_methods", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "classification"
    t.string "product_name"
    t.string "company"
    t.string "note"
    t.string "source", default: "official", null: false
    t.integer "display_order"
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_micro_susceptibility_methods_on_code", unique: true
    t.index ["search_name"], name: "index_master_micro_susceptibility_methods_on_search_name"
  end

  create_table "master_modifiers", force: :cascade do |t|
    t.string "change_category"
    t.string "management_number", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "exchange_code"
    t.string "connection_position_category"
    t.string "modifier_category"
    t.string "exclusive_group_code"
    t.string "receipt_code"
    t.string "description_label"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["exchange_code"], name: "index_master_modifiers_on_exchange_code"
    t.index ["management_number"], name: "index_master_modifiers_on_management_number", unique: true
  end

  create_table "master_national_public_expenses", force: :cascade do |t|
    t.text "priority", default: "", null: false
    t.text "law_number", default: "", null: false
    t.text "agency_unit", default: "", null: false
    t.text "agency_numbers", default: "", null: false
    t.text "department", default: "", null: false
    t.text "system_started_on", default: "", null: false
    t.text "program_started_on", default: "", null: false
    t.text "ends_on", default: "", null: false
    t.text "basis_law", default: "", null: false
    t.text "name", default: "", null: false
    t.text "disease_limited", default: "", null: false
    t.text "inpatient", default: "", null: false
    t.text "outpatient", default: "", null: false
    t.text "scope_note", default: "", null: false
    t.text "dietary_range", default: "", null: false
    t.text "living_range", default: "", null: false
    t.text "dietary_note", default: "", null: false
    t.text "other_law_priority", default: "", null: false
    t.text "regional_priority", default: "", null: false
    t.text "priority_note", default: "", null: false
    t.text "insurance_priority", default: "", null: false
    t.text "copayment_summary", default: "", null: false
    t.text "subsidy_method", default: "", null: false
    t.text "insurance_ratio_30", default: "", null: false
    t.text "public_ratio_30", default: "", null: false
    t.text "patient_ratio_30", default: "", null: false
    t.text "insurance_ratio_20", default: "", null: false
    t.text "public_ratio_20", default: "", null: false
    t.text "patient_ratio_20", default: "", null: false
    t.text "insurance_ratio_10", default: "", null: false
    t.text "public_ratio_10", default: "", null: false
    t.text "patient_ratio_10", default: "", null: false
    t.text "welfare_applicable", default: "", null: false
    t.text "welfare_combined", default: "", null: false
    t.text "welfare_public_ratio", default: "", null: false
    t.text "welfare_assistance_ratio", default: "", null: false
    t.text "uninsured_public_ratio", default: "", null: false
    t.text "uninsured_patient_ratio", default: "", null: false
    t.text "income_segment", default: "", null: false
    t.text "high_cost_long_term", default: "", null: false
    t.text "severe_patient", default: "", null: false
    t.text "severe_continuous", default: "", null: false
    t.text "ventilator", default: "", null: false
    t.text "borderline", default: "", null: false
    t.text "income_limit", default: "", null: false
    t.text "limit_amount", default: "", null: false
    t.text "per_diem", default: "", null: false
    t.text "per_diem_method", default: "", null: false
    t.text "limit_note", default: "", null: false
    t.text "other_limit_note", default: "", null: false
    t.text "limit_sheet", default: "", null: false
    t.text "limit_sheet_medium", default: "", null: false
    t.text "limit_sheet_note", default: "", null: false
    t.text "count_sheet", default: "", null: false
    t.text "count_sheet_medium", default: "", null: false
    t.text "count_sheet_note", default: "", null: false
    t.text "in_kind", default: "", null: false
    t.text "in_kind_partial", default: "", null: false
    t.text "in_kind_partial_note", default: "", null: false
    t.text "high_cost_public_priority", default: "", null: false
    t.text "high_cost_specified_benefit", default: "", null: false
    t.text "high_cost_specified_disease", default: "", null: false
    t.text "high_cost_ordinary", default: "", null: false
    t.text "special_calc", default: "", null: false
    t.text "special_reduction", default: "", null: false
    t.text "special_condition", default: "", null: false
    t.text "special_limit_by_ratio", default: "", null: false
    t.text "special_limit_30", default: "", null: false
    t.text "special_limit_20", default: "", null: false
    t.text "special_limit_10", default: "", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["law_number"], name: "index_master_national_public_expenses_on_law_number"
  end

  create_table "master_nursing_acts", force: :cascade do |t|
    t.string "change_category", default: "0", null: false
    t.string "manage_no", null: false
    t.string "level1_code", null: false
    t.string "level1_name"
    t.text "level1_definition"
    t.string "level2_code", null: false
    t.string "level2_name"
    t.text "level2_definition"
    t.string "level3_code", null: false
    t.string "level3_name"
    t.text "level3_definition"
    t.string "level4_code", null: false
    t.string "level4_name"
    t.text "level4_definition"
    t.text "example"
    t.string "updated_on"
    t.string "successor_manage_no"
    t.integer "sort_key"
    t.string "code_16", null: false
    t.boolean "active", default: true, null: false
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["active"], name: "index_master_nursing_acts_on_active"
    t.index ["code_16"], name: "index_master_nursing_acts_on_code_16"
    t.index ["level1_code", "level2_code", "level3_code"], name: "index_master_nursing_acts_on_levels"
    t.index ["manage_no"], name: "index_master_nursing_acts_on_manage_no", unique: true
  end

  create_table "master_nursing_acuity_codes", force: :cascade do |t|
    t.string "kind", null: false
    t.string "item_code", null: false
    t.string "item_label"
    t.string "code", null: false
    t.string "name"
    t.boolean "form_i_only", default: false, null: false
    t.integer "days"
    t.integer "display_order", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "form", default: "general", null: false
    t.index ["form", "kind", "code"], name: "index_master_nursing_acuity_codes_on_form_and_kind_and_code"
    t.index ["kind", "code"], name: "index_master_nursing_acuity_codes_on_kind_and_code"
  end

  create_table "master_nursing_observation_results", force: :cascade do |t|
    t.string "result_group_code", null: false
    t.string "result_code", null: false
    t.string "name", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["result_group_code"], name: "index_master_nursing_observation_results_on_result_group_code"
  end

  create_table "master_nursing_observations", force: :cascade do |t|
    t.string "change_category", default: "0", null: false
    t.string "manage_no", null: false
    t.string "search_category_1"
    t.string "search_category_2"
    t.string "search_category_3"
    t.string "search_category_4"
    t.string "search_category_5"
    t.string "search_category_6"
    t.string "search_category_7"
    t.string "search_category_8"
    t.string "advanced_category"
    t.string "name", null: false
    t.string "kana"
    t.string "focus"
    t.string "site"
    t.string "phase"
    t.string "other"
    t.string "criteria"
    t.string "result_manage_no"
    t.string "expression_type"
    t.string "unit"
    t.string "result_1"
    t.string "result_2"
    t.string "result_3"
    t.string "result_4"
    t.string "result_5"
    t.string "result_6"
    t.string "result_7"
    t.string "result_8"
    t.string "result_9"
    t.string "result_10"
    t.string "result_11"
    t.string "result_12"
    t.string "result_13"
    t.string "result_14"
    t.string "result_15"
    t.string "result_16"
    t.string "result_17"
    t.string "result_18"
    t.string "updated_on"
    t.string "successor_manage_no"
    t.string "name2"
    t.string "unit_code"
    t.string "result_group_code"
    t.string "adoption_category"
    t.string "exchange_code"
    t.boolean "active", default: true, null: false
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["active"], name: "index_master_nursing_observations_on_active"
    t.index ["manage_no"], name: "index_master_nursing_observations_on_manage_no"
  end

  create_table "master_nursing_standard_plans", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "search_name"
    t.string "search_kana"
    t.string "diagnosis_code"
    t.jsonb "goals", default: [], null: false
    t.jsonb "activities", default: [], null: false
    t.text "note"
    t.boolean "active", default: true, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_nursing_standard_plans_on_code", unique: true
    t.index ["diagnosis_code"], name: "index_master_nursing_standard_plans_on_diagnosis_code"
  end

  create_table "master_nursing_terms", force: :cascade do |t|
    t.string "taxonomy", null: false
    t.string "level", null: false
    t.string "code", null: false
    t.string "parent_code"
    t.string "name", null: false
    t.string "name_kana"
    t.string "search_name"
    t.string "search_kana"
    t.string "diagnosis_type"
    t.text "definition"
    t.text "guidance"
    t.jsonb "items", default: [], null: false
    t.string "source", default: "local", null: false
    t.boolean "active", default: true, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["taxonomy", "code"], name: "index_master_nursing_terms_on_taxonomy_and_code", unique: true
    t.index ["taxonomy", "parent_code"], name: "index_master_nursing_terms_on_taxonomy_and_parent_code"
  end

  create_table "master_nursing_units", force: :cascade do |t|
    t.string "unit_code", null: false
    t.string "name", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["unit_code"], name: "index_master_nursing_units_on_unit_code", unique: true
  end

  create_table "master_oral_exam_codes", force: :cascade do |t|
    t.string "record", null: false
    t.string "item", null: false
    t.string "item_name"
    t.string "code", null: false
    t.string "display", null: false
    t.string "tf_ref"
    t.string "cs_name"
    t.string "cs_oid"
    t.string "note"
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["item", "code"], name: "index_master_oral_exam_codes_on_item_and_code", unique: true
    t.index ["record"], name: "index_master_oral_exam_codes_on_record"
  end

  create_table "master_patho_collection_methods", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_patho_collection_methods_on_code", unique: true
  end

  create_table "master_patho_organs", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "icd10"
    t.string "source", default: "official", null: false
    t.boolean "frequent", default: false, null: false
    t.integer "display_order"
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_patho_organs_on_code", unique: true
    t.index ["search_name"], name: "index_master_patho_organs_on_search_name"
  end

  create_table "master_pathway_assessments", force: :cascade do |t|
    t.string "pathway_code", null: false
    t.bigint "unit_id", null: false
    t.integer "display_order"
    t.string "assessment_key", null: false
    t.string "name", null: false
    t.string "category_code"
    t.string "category_name"
    t.string "code_system"
    t.string "code"
    t.string "proper_value"
    t.string "nursing_observation_manage_no"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.float "proper_low"
    t.float "proper_high"
    t.jsonb "proper_values"
    t.index ["pathway_code", "assessment_key"], name: "idx_on_pathway_code_assessment_key_c4770a6564"
    t.index ["unit_id", "assessment_key"], name: "index_master_pathway_assessments_on_unit_id_and_assessment_key", unique: true
    t.index ["unit_id"], name: "index_master_pathway_assessments_on_unit_id"
  end

  create_table "master_pathway_events", force: :cascade do |t|
    t.string "pathway_code", null: false
    t.integer "display_order"
    t.integer "elapsed_days", null: false
    t.integer "path_step", default: 1, null: false
    t.string "path_step_name"
    t.string "title"
    t.string "allowable_condition_type"
    t.integer "allowable_days"
    t.integer "allowable_range_low"
    t.integer "allowable_range_high"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "phase_key", null: false
    t.string "major_event_name"
    t.string "major_event_task_key"
    t.index ["pathway_code", "phase_key", "elapsed_days", "path_step"], name: "idx_master_pathway_events_day", unique: true
  end

  create_table "master_pathway_indications", force: :cascade do |t|
    t.string "pathway_code", null: false
    t.integer "display_order"
    t.string "management_number", null: false
    t.string "name", null: false
    t.string "icd10"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["pathway_code"], name: "index_master_pathway_indications_on_pathway_code"
  end

  create_table "master_pathway_oat_units", force: :cascade do |t|
    t.string "pathway_code", null: false
    t.bigint "event_id", null: false
    t.integer "display_order"
    t.string "unit_key", null: false
    t.string "name", null: false
    t.string "category"
    t.string "code_system"
    t.string "code"
    t.boolean "critical", default: false, null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "subcategory_code"
    t.string "subcategory_name"
    t.index ["event_id", "unit_key"], name: "index_master_pathway_oat_units_on_event_id_and_unit_key", unique: true
    t.index ["event_id"], name: "index_master_pathway_oat_units_on_event_id"
    t.index ["pathway_code", "unit_key"], name: "index_master_pathway_oat_units_on_pathway_code_and_unit_key"
  end

  create_table "master_pathway_phase_branches", force: :cascade do |t|
    t.string "pathway_code", null: false
    t.string "from_phase_key", null: false
    t.string "to_phase_key"
    t.text "criteria"
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["pathway_code", "from_phase_key"], name: "idx_master_pathway_phase_branches_from"
  end

  create_table "master_pathway_phases", force: :cascade do |t|
    t.string "pathway_code", null: false
    t.string "phase_key", null: false
    t.integer "display_order"
    t.string "name"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["pathway_code", "phase_key"], name: "index_master_pathway_phases_on_pathway_code_and_phase_key", unique: true
  end

  create_table "master_pathway_tasks", force: :cascade do |t|
    t.string "pathway_code", null: false
    t.bigint "unit_id", null: false
    t.bigint "assessment_id"
    t.integer "display_order"
    t.string "task_key", null: false
    t.string "name", null: false
    t.string "category_lv1", null: false
    t.string "category_lv2"
    t.string "code"
    t.string "order_type"
    t.string "order_label"
    t.jsonb "order_values", default: {}, null: false
    t.integer "order_schema_version"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["assessment_id"], name: "index_master_pathway_tasks_on_assessment_id"
    t.index ["pathway_code", "task_key"], name: "index_master_pathway_tasks_on_pathway_code_and_task_key"
    t.index ["unit_id", "task_key"], name: "index_master_pathway_tasks_on_unit_id_and_task_key", unique: true
    t.index ["unit_id"], name: "index_master_pathway_tasks_on_unit_id"
  end

  create_table "master_pathway_variance_reasons", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "category", null: false
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_pathway_variance_reasons_on_code", unique: true
  end

  create_table "master_pathways", force: :cascade do |t|
    t.string "pathway_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.string "version"
    t.string "department_code"
    t.string "department_name"
    t.string "setting", default: "inpatient", null: false
    t.integer "scheduled_days"
    t.text "adaptive_criteria"
    t.string "protocol_base"
    t.string "status", default: "draft", null: false
    t.date "approved_on"
    t.string "approved_by"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "copied_from_code"
    t.string "search_name"
    t.string "search_kana"
    t.string "search_short_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "standard_path_code"
    t.string "standard_path_name"
    t.string "template_version"
    t.index ["copied_from_code"], name: "index_master_pathways_on_copied_from_code"
    t.index ["department_code"], name: "index_master_pathways_on_department_code"
    t.index ["pathway_code"], name: "index_master_pathways_on_pathway_code", unique: true
    t.index ["search_kana"], name: "idx_master_pathways_search_kana_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["search_name"], name: "idx_master_pathways_search_name_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["search_short_name"], name: "idx_master_pathways_search_short_name_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["status"], name: "index_master_pathways_on_status"
  end

  create_table "master_patient_cautions", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "category", null: false
    t.string "pictogram"
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_patient_cautions_on_code", unique: true
  end

  create_table "master_pharmacist_intervention_types", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_pharmacist_intervention_types_on_code", unique: true
  end

  create_table "master_physio_dataset_details", force: :cascade do |t|
    t.string "dataset_code", null: false
    t.string "detail_type", null: false
    t.string "code", null: false
    t.decimal "default_quantity", precision: 10, scale: 2
    t.string "route_code"
    t.integer "display_order"
    t.boolean "default_selected", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["dataset_code", "detail_type", "code"], name: "index_physio_dataset_details_on_dataset_type_code", unique: true
    t.index ["dataset_code"], name: "index_master_physio_dataset_details_on_dataset_code"
  end

  create_table "master_physio_datasets", force: :cascade do |t|
    t.string "dataset_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["dataset_code"], name: "index_master_physio_datasets_on_dataset_code", unique: true
  end

  create_table "master_physio_exam_types", force: :cascade do |t|
    t.string "exam_type_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_short_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["exam_type_code"], name: "index_master_physio_exam_types_on_exam_type_code", unique: true
    t.index ["search_name"], name: "index_master_physio_exam_types_on_search_name"
  end

  create_table "master_physio_item_layout_cells", force: :cascade do |t|
    t.integer "layout_id", null: false
    t.integer "grid_row", null: false
    t.integer "grid_column", null: false
    t.string "cell_type", default: "item", null: false
    t.string "item_code"
    t.string "display_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["item_code"], name: "index_master_physio_item_layout_cells_on_item_code"
    t.index ["layout_id", "grid_row", "grid_column"], name: "index_physio_layout_cells_on_layout_and_position", unique: true
  end

  create_table "master_physio_item_layouts", force: :cascade do |t|
    t.string "name", null: false
    t.integer "row_count", default: 10, null: false
    t.integer "column_count", default: 5, null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["name"], name: "index_master_physio_item_layouts_on_name", unique: true
  end

  create_table "master_physio_items", force: :cascade do |t|
    t.string "item_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.string "kind", default: "single", null: false
    t.string "exam_type_code"
    t.date "valid_from"
    t.date "valid_to"
    t.string "receipt_code"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_short_name"
    t.string "search_kana"
    t.string "purpose_template_canonical"
    t.string "remarks_template_canonical"
    t.boolean "groupable", default: true, null: false
    t.string "dataset_code"
    t.boolean "requires_perform_input", default: true, null: false
    t.boolean "requires_appointment", default: false, null: false
    t.integer "duration_minutes"
    t.string "appointment_schedule_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "report_findings_template_canonical"
    t.index ["dataset_code"], name: "index_master_physio_items_on_dataset_code"
    t.index ["exam_type_code"], name: "index_master_physio_items_on_exam_type_code"
    t.index ["groupable"], name: "index_master_physio_items_on_groupable"
    t.index ["item_code"], name: "index_master_physio_items_on_item_code", unique: true
    t.index ["kind"], name: "index_master_physio_items_on_kind"
  end

  create_table "master_physio_set_items", force: :cascade do |t|
    t.string "set_item_code", null: false
    t.string "member_item_code", null: false
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["member_item_code"], name: "index_master_physio_set_items_on_member_item_code"
    t.index ["set_item_code", "member_item_code"], name: "index_physio_set_items_on_set_and_member", unique: true
  end

  create_table "master_populate_variables", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.string "kind", null: false
    t.string "questionnaire_url"
    t.string "link_id"
    t.string "scope"
    t.string "attr"
    t.text "expression"
    t.text "description"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_populate_variables_on_code", unique: true
  end

  create_table "master_postal_codes", force: :cascade do |t|
    t.string "postal_code", null: false
    t.string "jis_code"
    t.string "prefecture", null: false
    t.string "city", null: false
    t.string "town", default: "", null: false
    t.string "prefecture_kana"
    t.string "city_kana"
    t.string "town_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["postal_code"], name: "index_master_postal_codes_on_postal_code"
  end

  create_table "master_promised_prescription_items", force: :cascade do |t|
    t.bigint "promised_prescription_id", null: false
    t.string "medicine_code", null: false
    t.decimal "amount", precision: 10, scale: 3, null: false
    t.string "unit_name"
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["medicine_code"], name: "index_master_promised_prescription_items_on_medicine_code"
    t.index ["promised_prescription_id", "medicine_code"], name: "idx_promised_prescription_items_unique", unique: true
    t.index ["promised_prescription_id"], name: "idx_on_promised_prescription_id_7e97f4076f"
  end

  create_table "master_promised_prescriptions", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.decimal "base_amount", precision: 10, scale: 3, null: false
    t.string "unit_name", null: false
    t.boolean "mix", default: false, null: false
    t.integer "display_order"
    t.date "valid_from"
    t.date "valid_to"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_promised_prescriptions_on_code", unique: true
  end

  create_table "master_rad_dataset_details", force: :cascade do |t|
    t.string "dataset_code", null: false
    t.string "detail_type", null: false
    t.string "code", null: false
    t.decimal "default_quantity", precision: 10, scale: 2
    t.string "route_code"
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.boolean "default_selected", default: true, null: false
    t.index ["dataset_code", "detail_type", "code"], name: "index_rad_dataset_details_on_dataset_type_code", unique: true
    t.index ["dataset_code"], name: "index_master_rad_dataset_details_on_dataset_code"
  end

  create_table "master_rad_datasets", force: :cascade do |t|
    t.string "dataset_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["dataset_code"], name: "index_master_rad_datasets_on_dataset_code", unique: true
  end

  create_table "master_rad_item_layout_cells", force: :cascade do |t|
    t.integer "layout_id", null: false
    t.integer "grid_row", null: false
    t.integer "grid_column", null: false
    t.string "cell_type", default: "item", null: false
    t.string "item_code"
    t.string "display_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["item_code"], name: "index_master_rad_item_layout_cells_on_item_code"
    t.index ["layout_id", "grid_row", "grid_column"], name: "index_rad_layout_cells_on_layout_and_position", unique: true
  end

  create_table "master_rad_item_layouts", force: :cascade do |t|
    t.string "name", null: false
    t.integer "row_count", default: 10, null: false
    t.integer "column_count", default: 5, null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["name"], name: "index_master_rad_item_layouts_on_name", unique: true
  end

  create_table "master_rad_items", force: :cascade do |t|
    t.string "item_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.string "kind", default: "single", null: false
    t.string "modality_code"
    t.string "procedure_major_code"
    t.string "procedure_minor_code"
    t.string "procedure_extension_code"
    t.string "body_part_code"
    t.string "laterality_code"
    t.string "body_position_code"
    t.string "direction_code"
    t.string "detail_position_code"
    t.string "special_instruction_code"
    t.string "nuclide_code"
    t.string "generic_extension_code"
    t.string "jj1017_code"
    t.date "valid_from"
    t.date "valid_to"
    t.string "receipt_code"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_short_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "purpose_template_canonical"
    t.string "remarks_template_canonical"
    t.boolean "groupable", default: true, null: false
    t.string "dataset_code"
    t.boolean "requires_perform_input", default: true, null: false
    t.boolean "requires_appointment", default: false, null: false
    t.integer "duration_minutes"
    t.string "appointment_schedule_id"
    t.string "report_findings_template_canonical"
    t.string "site_comment_code"
    t.decimal "drl_ctdivol", precision: 10, scale: 2
    t.decimal "drl_dlp", precision: 10, scale: 2
    t.decimal "drl_dap", precision: 10, scale: 2
    t.decimal "drl_fluoroscopy_time", precision: 10, scale: 2
    t.decimal "drl_activity", precision: 10, scale: 2
    t.boolean "report_required", default: true, null: false
    t.index ["dataset_code"], name: "index_master_rad_items_on_dataset_code"
    t.index ["groupable"], name: "index_master_rad_items_on_groupable"
    t.index ["item_code"], name: "index_master_rad_items_on_item_code", unique: true
    t.index ["jj1017_code"], name: "index_master_rad_items_on_jj1017_code"
    t.index ["kind"], name: "index_master_rad_items_on_kind"
    t.index ["modality_code"], name: "index_master_rad_items_on_modality_code"
  end

  create_table "master_rad_jj1017_codes", force: :cascade do |t|
    t.string "element", null: false
    t.string "code", null: false
    t.string "name", null: false
    t.string "name_english"
    t.string "common_name"
    t.string "jj_version"
    t.text "note"
    t.string "source", default: "official", null: false
    t.integer "display_order"
    t.string "major_part_code"
    t.string "organ_system_code"
    t.boolean "use_general", default: false, null: false
    t.boolean "use_ct", default: false, null: false
    t.boolean "use_mr", default: false, null: false
    t.boolean "use_us", default: false, null: false
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["element", "code"], name: "index_rad_jj1017_codes_on_element_and_code", unique: true
    t.index ["search_name"], name: "index_master_rad_jj1017_codes_on_search_name"
  end

  create_table "master_rad_jj1017_frequent_codes", force: :cascade do |t|
    t.string "category", null: false
    t.string "jj1017_code", null: false
    t.string "name", null: false
    t.integer "display_order"
    t.string "search_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["category", "jj1017_code"], name: "index_rad_frequent_codes_on_category_and_code", unique: true
    t.index ["search_name"], name: "index_master_rad_jj1017_frequent_codes_on_search_name"
  end

  create_table "master_rad_materials", force: :cascade do |t|
    t.string "material_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "maker"
    t.string "model_number"
    t.string "receipt_material_code"
    t.string "unit_name"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["material_code"], name: "index_master_rad_materials_on_material_code", unique: true
    t.index ["receipt_material_code"], name: "index_master_rad_materials_on_receipt_material_code"
  end

  create_table "master_rad_set_items", force: :cascade do |t|
    t.string "set_item_code", null: false
    t.string "member_item_code", null: false
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["member_item_code"], name: "index_master_rad_set_items_on_member_item_code"
    t.index ["set_item_code", "member_item_code"], name: "index_rad_set_items_on_set_and_member", unique: true
  end

  create_table "master_radiotherapy_devices", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "device_type", default: "linac", null: false
    t.jsonb "modality_codes", default: [], null: false
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_radiotherapy_devices_on_code", unique: true
  end

  create_table "master_radiotherapy_modalities", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "dose_unit", default: "Gy", null: false
    t.string "reference_system"
    t.string "reference_code"
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_radiotherapy_modalities_on_code", unique: true
  end

  create_table "master_radiotherapy_protocols", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "intent"
    t.jsonb "volumes", default: [], null: false
    t.jsonb "phases", default: [], null: false
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_radiotherapy_protocols_on_code", unique: true
  end

  create_table "master_radiotherapy_stop_reasons", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "kind", default: "both", null: false
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_master_radiotherapy_stop_reasons_on_code", unique: true
  end

  create_table "master_radiotherapy_techniques", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "abbreviation"
    t.jsonb "modality_codes", default: [], null: false
    t.string "reference_system"
    t.string "reference_code"
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "receipt_code"
    t.string "receipt_code_second"
    t.string "management_receipt_code"
    t.index ["code"], name: "index_master_radiotherapy_techniques_on_code", unique: true
  end

  create_table "master_regimen_adverse_events", force: :cascade do |t|
    t.string "regimen_code", null: false
    t.integer "display_order"
    t.string "term", null: false
    t.integer "grade"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["regimen_code"], name: "index_master_regimen_adverse_events_on_regimen_code"
  end

  create_table "master_regimen_drugs", force: :cascade do |t|
    t.string "regimen_code", null: false
    t.bigint "step_id", null: false
    t.integer "display_order"
    t.string "drug_role", null: false
    t.string "medicine_code", null: false
    t.string "dose_basis", null: false
    t.decimal "dose_value", precision: 12, scale: 3
    t.string "dose_unit"
    t.decimal "dose_max", precision: 12, scale: 3
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.jsonb "dose_table"
    t.index ["medicine_code"], name: "index_master_regimen_drugs_on_medicine_code"
    t.index ["regimen_code"], name: "index_master_regimen_drugs_on_regimen_code"
    t.index ["step_id", "display_order"], name: "index_master_regimen_drugs_on_step_id_and_display_order"
  end

  create_table "master_regimen_indications", force: :cascade do |t|
    t.string "regimen_code", null: false
    t.integer "display_order"
    t.string "management_number", null: false
    t.string "name", null: false
    t.string "icd10"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["regimen_code"], name: "index_master_regimen_indications_on_regimen_code"
  end

  create_table "master_regimen_lab_criteria", force: :cascade do |t|
    t.string "regimen_code", null: false
    t.integer "display_order"
    t.string "category", null: false
    t.string "analyte_code"
    t.string "item_name", null: false
    t.string "unit"
    t.decimal "lower_limit", precision: 12, scale: 3
    t.decimal "upper_limit", precision: 12, scale: 3
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "result_item_code"
    t.string "expected_result"
    t.integer "valid_days"
    t.index ["analyte_code"], name: "index_master_regimen_lab_criteria_on_analyte_code"
    t.index ["regimen_code"], name: "index_master_regimen_lab_criteria_on_regimen_code"
  end

  create_table "master_regimen_steps", force: :cascade do |t|
    t.string "regimen_code", null: false
    t.integer "display_order"
    t.string "name"
    t.jsonb "days", default: [], null: false
    t.string "usage_type", null: false
    t.string "route_code"
    t.string "method_code"
    t.string "line_code"
    t.integer "infusion_minutes"
    t.decimal "rate", precision: 10, scale: 1
    t.string "device_note"
    t.string "usage_code"
    t.integer "dose_days"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["regimen_code", "display_order"], name: "index_master_regimen_steps_on_regimen_code_and_display_order"
  end

  create_table "master_regimens", force: :cascade do |t|
    t.string "regimen_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.string "department_code"
    t.string "department_name"
    t.string "purpose"
    t.string "setting"
    t.integer "treatment_days"
    t.integer "rest_days"
    t.integer "planned_cycles"
    t.string "emetic_risk"
    t.string "status", default: "draft", null: false
    t.date "approved_on"
    t.string "approved_by"
    t.text "indication_note"
    t.text "discontinuation_criteria"
    t.text "dose_reduction_criteria"
    t.text "references_note"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.string "search_short_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "copied_from_code"
    t.index ["copied_from_code"], name: "index_master_regimens_on_copied_from_code"
    t.index ["department_code"], name: "index_master_regimens_on_department_code"
    t.index ["regimen_code"], name: "index_master_regimens_on_regimen_code", unique: true
    t.index ["search_kana"], name: "idx_master_regimens_search_kana_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["search_name"], name: "idx_master_regimens_search_name_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["search_short_name"], name: "idx_master_regimens_search_short_name_trgm", opclass: :gin_trgm_ops, using: :gin
    t.index ["status"], name: "index_master_regimens_on_status"
  end

  create_table "master_regional_public_expenses", force: :cascade do |t|
    t.text "name", default: "", null: false
    t.text "short_name", default: "", null: false
    t.text "prefecture_code", default: "", null: false
    t.text "city_code", default: "", null: false
    t.text "category1", default: "", null: false
    t.text "category2", default: "", null: false
    t.text "category3", default: "", null: false
    t.text "payer_number", default: "", null: false
    t.text "subdivision_code", default: "", null: false
    t.text "valid_from", default: "", null: false
    t.text "valid_to", default: "", null: false
    t.text "age_from_basis", default: "", null: false
    t.text "age_from", default: "", null: false
    t.text "age_until_basis", default: "", null: false
    t.text "age_until", default: "", null: false
    t.text "inpatient", default: "", null: false
    t.text "outpatient", default: "", null: false
    t.text "social_insurance", default: "", null: false
    t.text "national_insurance", default: "", null: false
    t.text "late_elderly", default: "", null: false
    t.text "single_parent_target", default: "", null: false
    t.text "income_segment", default: "", null: false
    t.text "income_segment_name", default: "", null: false
    t.text "high_cost_long_term", default: "", null: false
    t.text "severe_patient", default: "", null: false
    t.text "severe_continuous", default: "", null: false
    t.text "ventilator", default: "", null: false
    t.text "schooling", default: "", null: false
    t.text "multi_child", default: "", null: false
    t.text "multi_child_count", default: "", null: false
    t.text "multi_child_order", default: "", null: false
    t.text "scope_combination", default: "", null: false
    t.text "scope_and_items", default: "", null: false
    t.text "scope_or_items", default: "", null: false
    t.text "subsidy_method", default: "", null: false
    t.text "condition_kind", default: "", null: false
    t.text "first_visit_only", default: "", null: false
    t.text "first_admission_only", default: "", null: false
    t.text "continuous_admission", default: "", null: false
    t.text "admission_month_from", default: "", null: false
    t.text "admission_month_to", default: "", null: false
    t.text "visit_count_from", default: "", null: false
    t.text "visit_count_to", default: "", null: false
    t.text "accumulate_before_insurance_change", default: "", null: false
    t.text "inpatient_range", default: "", null: false
    t.text "inpatient_fixed_amount", default: "", null: false
    t.text "inpatient_ratio", default: "", null: false
    t.text "inpatient_fraction_numerator", default: "", null: false
    t.text "inpatient_fraction_denominator", default: "", null: false
    t.text "outpatient_range", default: "", null: false
    t.text "outpatient_fixed_amount", default: "", null: false
    t.text "outpatient_ratio", default: "", null: false
    t.text "outpatient_fraction_numerator", default: "", null: false
    t.text "outpatient_fraction_denominator", default: "", null: false
    t.text "dietary_range", default: "", null: false
    t.text "living_range", default: "", null: false
    t.text "limit_kind", default: "", null: false
    t.text "limit_combined", default: "", null: false
    t.text "inpatient_multiple_reduction", default: "", null: false
    t.text "outpatient_multiple_reduction", default: "", null: false
    t.text "rounding_unit", default: "", null: false
    t.text "rounding_method", default: "", null: false
    t.text "inpatient_limit_per_day", default: "", null: false
    t.text "inpatient_day_from", default: "", null: false
    t.text "inpatient_day_to", default: "", null: false
    t.text "inpatient_limit_per_month", default: "", null: false
    t.text "inpatient_limit_per_month_multiple", default: "", null: false
    t.text "outpatient_limit_per_visit", default: "", null: false
    t.text "outpatient_visit_limit_count", default: "", null: false
    t.text "outpatient_limit_per_day", default: "", null: false
    t.text "outpatient_day_limit_count", default: "", null: false
    t.text "outpatient_limit_per_month", default: "", null: false
    t.text "outpatient_limit_per_month_multiple", default: "", null: false
    t.text "dietary_limit_per_day", default: "", null: false
    t.text "dietary_limit_per_month", default: "", null: false
    t.text "living_limit_per_day", default: "", null: false
    t.text "living_limit_per_month", default: "", null: false
    t.text "other_subsidy", default: "", null: false
    t.text "other_program1", default: "", null: false
    t.text "other_program2", default: "", null: false
    t.text "other_program3", default: "", null: false
    t.text "priority", default: "", null: false
    t.text "living_split", default: "", null: false
    t.text "living_dietary_range", default: "", null: false
    t.text "living_environment_range", default: "", null: false
    t.text "living_dietary_limit_per_day", default: "", null: false
    t.text "living_dietary_limit_per_month", default: "", null: false
    t.text "living_environment_limit_per_day", default: "", null: false
    t.text "living_environment_limit_per_month", default: "", null: false
    t.text "accumulate_before_payer_change", default: "", null: false
    t.text "accumulate_law_number1", default: "", null: false
    t.text "accumulate_law_number2", default: "", null: false
    t.text "accumulate_law_number3", default: "", null: false
    t.text "accumulate_law_number4", default: "", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["payer_number"], name: "index_master_regional_public_expenses_on_payer_number"
  end

  create_table "master_schema_categories", force: :cascade do |t|
    t.string "name", null: false
    t.bigint "parent_id"
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["parent_id"], name: "index_master_schema_categories_on_parent_id"
  end

  create_table "master_schemas", force: :cascade do |t|
    t.string "name", null: false
    t.bigint "category_id"
    t.text "image", null: false
    t.text "thumbnail", null: false
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["category_id"], name: "index_master_schemas_on_category_id"
  end

  create_table "master_surgery_categories", force: :cascade do |t|
    t.string "category_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "parent_code"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["category_code"], name: "index_master_surgery_categories_on_category_code", unique: true
    t.index ["parent_code"], name: "index_master_surgery_categories_on_parent_code"
  end

  create_table "master_surgery_items", force: :cascade do |t|
    t.string "item_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.date "valid_from"
    t.date "valid_to"
    t.string "receipt_code"
    t.integer "default_duration_minutes"
    t.string "default_approach"
    t.string "default_position"
    t.string "default_anesthesia_methods"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_short_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.boolean "requires_laterality", default: false, null: false
    t.string "preop_template_canonical"
    t.string "category_code"
    t.index ["category_code"], name: "index_master_surgery_items_on_category_code"
    t.index ["item_code"], name: "index_master_surgery_items_on_item_code", unique: true
  end

  create_table "master_surgery_room_blocks", force: :cascade do |t|
    t.string "location_id", null: false
    t.string "location_name"
    t.integer "weekday", null: false
    t.string "start_time", null: false
    t.string "end_time", null: false
    t.string "department_code", null: false
    t.string "department_name"
    t.date "valid_from"
    t.date "valid_to"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["location_id", "weekday"], name: "index_master_surgery_room_blocks_on_location_id_and_weekday"
  end

  create_table "master_transfusion_products", force: :cascade do |t|
    t.string "item_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.string "abbreviation"
    t.string "category", default: "rbc", null: false
    t.string "unit_label", default: "単位", null: false
    t.integer "default_units"
    t.boolean "requires_crossmatch", default: true, null: false
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "medicine_code"
    t.boolean "requires_irradiation", default: false, null: false
    t.integer "shelf_life_days"
    t.index ["category"], name: "index_master_transfusion_products_on_category"
    t.index ["item_code"], name: "index_master_transfusion_products_on_item_code", unique: true
  end

  create_table "master_treatment_dataset_details", force: :cascade do |t|
    t.string "dataset_code", null: false
    t.string "detail_type", null: false
    t.string "code", null: false
    t.decimal "default_quantity", precision: 10, scale: 2
    t.string "route_code"
    t.integer "display_order"
    t.boolean "default_selected", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["dataset_code", "detail_type", "code"], name: "index_treatment_dataset_details_on_dataset_type_code", unique: true
    t.index ["dataset_code"], name: "index_master_treatment_dataset_details_on_dataset_code"
  end

  create_table "master_treatment_datasets", force: :cascade do |t|
    t.string "dataset_code", null: false
    t.string "name", null: false
    t.string "name_kana"
    t.date "valid_from"
    t.date "valid_to"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_kana"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["dataset_code"], name: "index_master_treatment_datasets_on_dataset_code", unique: true
  end

  create_table "master_treatment_item_layout_cells", force: :cascade do |t|
    t.integer "layout_id", null: false
    t.integer "grid_row", null: false
    t.integer "grid_column", null: false
    t.string "cell_type", default: "item", null: false
    t.string "item_code"
    t.string "display_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["item_code"], name: "index_master_treatment_item_layout_cells_on_item_code"
    t.index ["layout_id", "grid_row", "grid_column"], name: "index_treatment_layout_cells_on_layout_and_position", unique: true
  end

  create_table "master_treatment_item_layouts", force: :cascade do |t|
    t.string "name", null: false
    t.integer "row_count", default: 10, null: false
    t.integer "column_count", default: 5, null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["name"], name: "index_master_treatment_item_layouts_on_name", unique: true
  end

  create_table "master_treatment_items", force: :cascade do |t|
    t.string "item_code", null: false
    t.string "name", null: false
    t.string "short_name"
    t.string "name_kana"
    t.string "kind", default: "single", null: false
    t.date "valid_from"
    t.date "valid_to"
    t.string "receipt_code"
    t.integer "display_order"
    t.text "note"
    t.string "search_name"
    t.string "search_short_name"
    t.string "search_kana"
    t.boolean "groupable", default: true, null: false
    t.string "dataset_code"
    t.boolean "requires_perform_input", default: true, null: false
    t.boolean "requires_appointment", default: false, null: false
    t.integer "duration_minutes"
    t.string "appointment_schedule_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["dataset_code"], name: "index_master_treatment_items_on_dataset_code"
    t.index ["groupable"], name: "index_master_treatment_items_on_groupable"
    t.index ["item_code"], name: "index_master_treatment_items_on_item_code", unique: true
    t.index ["kind"], name: "index_master_treatment_items_on_kind"
  end

  create_table "master_treatment_set_items", force: :cascade do |t|
    t.string "set_item_code", null: false
    t.string "member_item_code", null: false
    t.integer "display_order"
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["member_item_code"], name: "index_master_treatment_set_items_on_member_item_code"
    t.index ["set_item_code", "member_item_code"], name: "index_treatment_set_items_on_set_and_member", unique: true
  end

  create_table "master_vaccine_products", force: :cascade do |t|
    t.bigint "vaccine_type_id", null: false
    t.string "hot_code", null: false
    t.string "name", null: false
    t.string "manufacturer"
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["vaccine_type_id", "hot_code", "name"], name: "index_master_vaccine_products_unique", unique: true
    t.index ["vaccine_type_id"], name: "index_master_vaccine_products_on_vaccine_type_id"
  end

  create_table "master_vaccine_types", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.string "program"
    t.string "route"
    t.decimal "dose_ml", precision: 5, scale: 2
    t.integer "doses"
    t.boolean "seasonal", default: false, null: false
    t.boolean "enabled", default: true, null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.integer "interval_days"
    t.boolean "live", default: false, null: false
    t.integer "age_from_months"
    t.integer "age_to_months"
    t.index ["code"], name: "index_master_vaccine_types_on_code", unique: true
  end

  create_table "master_ward_maps", force: :cascade do |t|
    t.string "ward_location_id", null: false
    t.string "ward_name"
    t.jsonb "layout", default: {}, null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["ward_location_id"], name: "index_master_ward_maps_on_ward_location_id", unique: true
  end

  create_table "nursing_assignments", force: :cascade do |t|
    t.string "ward_id", null: false
    t.date "assigned_on", null: false
    t.string "shift", null: false
    t.string "patient_id", null: false
    t.string "practitioner_id", null: false
    t.string "practitioner_name"
    t.string "assigned_by_id"
    t.string "assigned_by_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["assigned_on", "shift", "patient_id"], name: "idx_on_assigned_on_shift_patient_id_9adba4e0f0", unique: true
    t.index ["practitioner_id", "assigned_on"], name: "index_nursing_assignments_on_practitioner_id_and_assigned_on"
    t.index ["ward_id", "assigned_on"], name: "index_nursing_assignments_on_ward_id_and_assigned_on"
  end

  create_table "order_set_entries", force: :cascade do |t|
    t.bigint "order_set_id", null: false
    t.integer "display_order"
    t.string "order_type", null: false
    t.string "label"
    t.jsonb "values", default: {}, null: false
    t.integer "schema_version", default: 1, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["order_set_id", "display_order"], name: "index_order_set_entries_on_order_set_id_and_display_order"
  end

  create_table "order_sets", force: :cascade do |t|
    t.string "code", null: false
    t.string "kind", null: false
    t.bigint "parent_id"
    t.string "scope", null: false
    t.string "owner_id"
    t.string "owner_name"
    t.string "name", null: false
    t.integer "display_order"
    t.boolean "active", default: true, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_order_sets_on_code", unique: true
    t.index ["parent_id"], name: "index_order_sets_on_parent_id"
    t.index ["scope", "owner_id", "parent_id"], name: "index_order_sets_on_scope_and_owner_id_and_parent_id"
  end

  create_table "patient_chart_pins", force: :cascade do |t|
    t.string "patient_id", null: false
    t.bigint "chart_definition_id", null: false
    t.string "pinned_by_id"
    t.string "pinned_by_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["chart_definition_id"], name: "index_patient_chart_pins_on_chart_definition_id"
    t.index ["patient_id"], name: "index_patient_chart_pins_on_patient_id", unique: true
  end

  create_table "patient_folder_members", force: :cascade do |t|
    t.bigint "patient_folder_id", null: false
    t.string "patient_id", null: false
    t.string "note"
    t.string "added_by_id"
    t.string "added_by_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["patient_folder_id", "patient_id"], name: "idx_on_patient_folder_id_patient_id_56778fa054", unique: true
    t.index ["patient_id"], name: "index_patient_folder_members_on_patient_id"
  end

  create_table "patient_folders", force: :cascade do |t|
    t.bigint "parent_id"
    t.string "scope", null: false
    t.string "owner_id"
    t.string "owner_name"
    t.string "name", null: false
    t.integer "display_order"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["parent_id"], name: "index_patient_folders_on_parent_id"
    t.index ["scope", "owner_id", "parent_id"], name: "index_patient_folders_on_scope_and_owner_id_and_parent_id"
  end

  create_table "questionnaire_categories", force: :cascade do |t|
    t.string "code", null: false
    t.string "name", null: false
    t.integer "display_order", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code"], name: "index_questionnaire_categories_on_code", unique: true
    t.index ["name"], name: "index_questionnaire_categories_on_name", unique: true
  end

  create_table "receipt_admission_submissions", force: :cascade do |t|
    t.string "encounter_id", null: false
    t.string "patient_fhir_id", null: false
    t.date "admitted_on", null: false
    t.jsonb "timeline", default: {}, null: false
    t.datetime "synced_at", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["encounter_id"], name: "index_receipt_admission_submissions_on_encounter_id", unique: true
  end

  create_table "receipt_billing_submissions", force: :cascade do |t|
    t.string "patient_fhir_id", null: false
    t.date "perform_date", null: false
    t.string "department_code", default: "", null: false
    t.string "fingerprint", null: false
    t.string "registration_key", null: false
    t.datetime "sent_at", null: false
    t.datetime "checked_at"
    t.boolean "content_changed", default: false, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.boolean "inpatient", default: false, null: false
    t.index ["patient_fhir_id", "perform_date", "department_code"], name: "index_receipt_billing_submissions_on_visit", unique: true
    t.index ["perform_date"], name: "index_receipt_billing_submissions_on_perform_date"
  end

  create_table "reception_number_counters", force: :cascade do |t|
    t.date "day", null: false
    t.integer "last_number", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["day"], name: "index_reception_number_counters_on_day", unique: true
  end

  create_table "report_layouts", force: :cascade do |t|
    t.string "name", null: false
    t.string "questionnaire_url", null: false
    t.string "questionnaire_version", default: "", null: false
    t.text "tlf", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.text "mapping", default: "", null: false
    t.index ["questionnaire_url", "questionnaire_version"], name: "index_report_layouts_on_canonical", unique: true
  end

  create_table "smart_apps", force: :cascade do |t|
    t.string "name", null: false
    t.string "client_id", null: false
    t.string "launch_url", null: false
    t.string "display", default: "embed", null: false
    t.boolean "enabled", default: true, null: false
    t.integer "position", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["client_id"], name: "index_smart_apps_on_client_id", unique: true
  end

  create_table "ssmix2_messages", force: :cascade do |t|
    t.bigint "ssmix2_transaction_id"
    t.string "patient_id", null: false
    t.string "service_date", null: false
    t.string "data_kind", null: false
    t.string "order_no", null: false
    t.string "process", null: false
    t.string "department_code", default: "-", null: false
    t.string "transaction_at", null: false
    t.binary "body", null: false
    t.text "warnings", default: [], null: false, array: true
    t.string "status", default: "pending", null: false
    t.datetime "leased_at"
    t.integer "attempts", default: 0, null: false
    t.text "error"
    t.datetime "written_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "storage", default: "standard", null: false
    t.string "document_folder"
    t.string "document_name"
    t.jsonb "files", default: [], null: false
    t.index ["patient_id", "service_date", "data_kind", "order_no", "transaction_at"], name: "index_ssmix2_messages_on_file_name", unique: true
    t.index ["ssmix2_transaction_id"], name: "index_ssmix2_messages_on_ssmix2_transaction_id"
    t.index ["status", "id"], name: "index_ssmix2_messages_on_status_and_id"
  end

  create_table "ssmix2_order_numbers", force: :cascade do |t|
    t.string "resource_ref", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["resource_ref"], name: "index_ssmix2_order_numbers_on_resource_ref", unique: true
  end

  create_table "ssmix2_transactions", force: :cascade do |t|
    t.datetime "occurred_at", null: false
    t.string "actor_practitioner_id"
    t.string "method", null: false
    t.string "path", default: "", null: false
    t.jsonb "request", default: {}, null: false
    t.jsonb "response"
    t.string "status", default: "pending", null: false
    t.text "error"
    t.integer "attempts", default: 0, null: false
    t.datetime "leased_at"
    t.datetime "processed_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["status", "occurred_at"], name: "index_ssmix2_transactions_on_status_and_occurred_at"
  end

  create_table "supervisor_group_members", force: :cascade do |t|
    t.bigint "supervisor_group_id", null: false
    t.string "practitioner_fhir_id", null: false
    t.string "display_name", default: "", null: false
    t.string "role", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["practitioner_fhir_id"], name: "index_supervisor_group_members_on_practitioner_fhir_id"
    t.index ["supervisor_group_id", "practitioner_fhir_id"], name: "index_supervisor_group_members_on_group_and_practitioner", unique: true
    t.index ["supervisor_group_id"], name: "index_supervisor_group_members_on_supervisor_group_id"
  end

  create_table "supervisor_groups", force: :cascade do |t|
    t.string "name", null: false
    t.text "note"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["name"], name: "index_supervisor_groups_on_name", unique: true
  end

  create_table "users", force: :cascade do |t|
    t.string "login_id", null: false
    t.string "password_digest", null: false
    t.string "practitioner_fhir_id", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["login_id"], name: "index_users_on_login_id", unique: true
    t.index ["practitioner_fhir_id"], name: "index_users_on_practitioner_fhir_id", unique: true
  end

  create_table "waiting_board_links", force: :cascade do |t|
    t.string "token_digest", null: false
    t.string "label", null: false
    t.jsonb "location_ids", default: [], null: false
    t.string "created_by_id"
    t.string "created_by_name"
    t.datetime "revoked_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "token_salt"
    t.index ["token_digest"], name: "index_waiting_board_links_on_token_digest", unique: true
  end

  add_foreign_key "active_storage_attachments", "active_storage_blobs", column: "blob_id"
  add_foreign_key "active_storage_variant_records", "active_storage_blobs", column: "blob_id"
  add_foreign_key "document_template_pages", "document_templates", on_delete: :cascade
  add_foreign_key "document_templates", "file_categories", on_delete: :nullify
  add_foreign_key "master_formulary_entries", "master_formulary_groups", column: "formulary_group_id", on_delete: :cascade
  add_foreign_key "master_promised_prescription_items", "master_promised_prescriptions", column: "promised_prescription_id", on_delete: :cascade
  add_foreign_key "master_vaccine_products", "master_vaccine_types", column: "vaccine_type_id"
  add_foreign_key "ssmix2_messages", "ssmix2_transactions", on_delete: :nullify
  add_foreign_key "supervisor_group_members", "supervisor_groups", on_delete: :cascade
end
