Rails.application.routes.draw do
  # ホスティング環境(Render 等)のヘルスチェック用。DB 到達性は見ない軽量応答。
  get "up" => "rails/health#show", as: :rails_health_check

  # 画面から明示的にサーバーを起こすためのエンドポイント(backend + 上流の状態)。
  get "wakeup", to: "wakeup#show"

  scope "fhir", format: false do
    get "metadata", to: "fhir_proxy#relay", defaults: { fhir_path: "metadata" }
    # Transaction/batch Bundle は空パスへの POST として届く。catch-all の
    # "*fhir_path" は空文字にマッチしないため、専用ルートが必要。
    post "", to: "fhir_proxy#relay", defaults: { fhir_path: "" }
    match "*fhir_path", to: "fhir_proxy#relay", via: %i[get post put delete]
  end

  # アプリ本体のログイン(ID/パスワード)。医療従事者のログインアカウントは
  # 医療従事者登録ページから /auth/account で管理する。
  namespace :auth do
    resource :session, only: %i[show create destroy]
    resource :account, only: %i[show update destroy]
  end

  # 管理用: 上流 FHIR サーバーへの接続設定(SMART Backend Services)。
  # 単数リソース(単一行設定) + 接続テスト。
  namespace :admin do
    # 管理UIのログイン(ADMIN_TOKEN をパスフレーズにして HttpOnly セッションを張る)
    resource :session, only: %i[show create destroy]

    resource :fhir_connection_settings, only: %i[show update] do
      post :test, on: :collection
    end

    # 外部システム連携。システム(レセコン等)ごとの設定と、コード対応表。
    resources :external_systems, only: %i[index show update], param: :key do
      member do
        post :test
        post :regenerate_inbound_token
      end
      resource :code_mappings, only: %i[show update], controller: "external_code_mappings" do
        get :candidates, on: :collection
      end
    end

    # 上流 FHIR サーバーの管理API(/admin/oauth_clients、/admin/scopes)への中継。
    # ブラウザから上流を直接叩けない(CORS無効)ため、ここでサーバー間中継する。
    resources :oauth_clients, only: %i[index create destroy]
    get "scopes", to: "scopes#show"

    # カルテから起動する SMART アプリの台帳(docs/smart-app-launch-design.md)。
    resources :smart_apps, only: %i[index create update destroy]

    # CDS Hooks のサービス提供元(docs/cds-hooks-design.md)。discover は登録先の確認。
    resources :cds_services, only: %i[index create update destroy] do
      get :discover, on: :member
    end

    # 警告の集計と設定(docs/advisory-design.md §3.3)。種別 × 月の発火数・無視数。
    get "advisory_stats", to: "advisory_stats#show"

    # 帳票レイアウト(.tlf)の管理。Questionnaire の canonical と紐付けて保存する。
    resources :report_layouts, only: %i[index show create update destroy]

    # テンプレートカテゴリ(独自マスタ)。Questionnaire 側は拡張に code を持つ。
    resources :questionnaire_categories, only: %i[index create update destroy]

    # 標準テンプレート(db/seed_data/templates)。画面がインポートと同じ処理で取り込む。
    resources :standard_templates, only: %i[index show], param: :key

    # ファイルカテゴリ(独自マスタ)。取り込んだファイルの DocumentReference 側は
    # category の coding に code を持つ。
    resources :file_categories, only: %i[index create update destroy]

    # 文書テンプレート。Word / Excel の本体は file で、様式のページ画像は pages/:number で返す。
    # copy は様式の複製(Questionnaire は画面が先に作り、その canonical を受け取る)。export は様式の書き出し
    # (取り込みは画面が create で行う)。
    resources :document_templates, only: %i[index show create update destroy] do
      get :file, on: :member
      get :export, on: :member
      post :copy, on: :member
      get "pages/:number", action: :page, on: :member, constraints: { number: /\d+/ }
    end
  end

  # レセコン連携(docs/receipt-computer-integration.md)。患者・保険・受付は
  # レセコンが正本でカルテへ取り込み、カルテからは病名と診療行為(会計)だけを送る。
  namespace :integrations do
    scope "receipt", module: "receipt", as: "receipt" do
      # 単数リソースだと statuses に複数化されるので、コントローラを明示する。
      resource :status, only: :show, controller: "status"

      post "patients/refresh", to: "patients#refresh"
      post "patients", to: "patients#create"
      post "patients/register", to: "patients#register"
      post "patients/adopt", to: "patients#adopt"

      get "billings/preview", to: "billings#preview"
      get "billings/status", to: "billings#status"
      get "billings/states", to: "billings#states"
      get "billings/changes", to: "billings#changes"
      get "billings/inpatient_days", to: "billings#inpatient_days"
      post "billings", to: "billings#create"
      delete "billings", to: "billings#destroy"

      get "diagnoses/preview", to: "diagnoses#preview"
      post "diagnoses", to: "diagnoses#create"

      get "admissions/states", to: "admissions#states"
      get "admissions/preview", to: "admissions#preview"
      post "admissions/sync", to: "admissions#sync_one"

      # 院内エージェント(fhir-client-agent)からの通知。ログインではなく発行済みトークンで認証する。
      post "events", to: "events#create"
    end

    # SS-MIX2 標準化ストレージ出力(docs/ssmix2-export-design.md)。messages はエージェントが
    # 発行済みトークンで取りに来る受け口、status・failures・warnings は施設設定画面と確認画面が見る(ログイン認証)。
    scope "ssmix2", module: "ssmix2", as: "ssmix2" do
      get "messages", to: "messages#index"
      post "messages/ack", to: "messages#ack"
      resource :status, only: :show, controller: "status"
      get "failures", to: "failures#index"
      post "failures/retry", to: "failures#rerun"
      post "failures/discard", to: "failures#discard"
      get "warnings", to: "warnings#index"
    end

    # CDS Hooks(docs/cds-hooks-design.md)。カルテを開いたときの patient-view、処方フォームの order-select / order-sign、カードの無視の feedback。
    scope "cds", module: "cds", as: "cds" do
      post "patient_view", to: "hooks#patient_view"
      post "order_select", to: "hooks#order_select"
      post "order_sign", to: "hooks#order_sign"
      post "feedback", to: "hooks#feedback"
    end
  end

  # Web 問診(docs/web-intake-design.md)。職員用はログイン、患者用はリンクのトークン(ヘッダ)で認証する。
  scope "intake", module: "intake" do
    post "links", to: "staff#create_link"
    get "links", to: "staff#links"
    get "responses", to: "staff#responses"
    get "responses/:id", to: "staff#show_response"
    patch "responses/:id", to: "staff#update_response"
    get "public", to: "public#show"
    post "public/verify", to: "public#verify"
    post "public/responses", to: "public#create_response"
  end

  # 待合表示板(docs/waiting-board-design.md)。職員用はログイン、ロビーの画面はリンクのトークン(ヘッダ)で開く。
  scope "waiting_board", module: "waiting_board" do
    post "links", to: "staff#create_link"
    get "links", to: "staff#links"
    delete "links/:id", to: "staff#revoke_link"
    post "reception_numbers", to: "staff#create_reception_number"
    get "public", to: "public#show"
  end

  # 「自院」がどの Organization かと施設ごとの業務設定(ログイン済みユーザー全員が読み書きする)。
  resource :facility_settings, only: %i[show update]

  # カルテの「SMARTアプリ」タブ: 起動できる SMART アプリの一覧と EHR launch の起動(利用者ログイン)。
  resources :smart_apps, only: :index do
    post :launch, on: :member
  end

  # 取り込んだ DICOM(docs/imaging-design.md)。実体はこの backend が持ち、上流には
  # ImagingStudy だけを置く。UID はドットを含むので format を切り、制約で形を絞る。
  scope "imaging", module: "imaging", format: false do
    post "instances", to: "instances#create"
    get "instances/:sop_uid", to: "instances#show", constraints: { sop_uid: /[0-9.]+/ }
    get "studies", to: "studies#index"
    scope "studies/:study_uid", constraints: { study_uid: /[0-9.]+/ } do
      get "instances", to: "studies#instances"
      post "commit", to: "studies#commit"
      delete "", to: "studies#destroy"
    end
  end

  # 帳票出力(QuestionnaireResponse の PDF 化)。FHIR リソースではないため
  # /fhir とは別のプレーン JSON / PDF エンドポイント。
  namespace :reports do
    get "layouts", to: "layouts#show"
    get "questionnaire_responses/:id/pdf", to: "questionnaire_response_pdfs#show"
    # 検体ラベル(オーダー 1 件ぶん。1 ページ = 採取管 1 本)
    get "lab_labels/:order_id/pdf", to: "lab_label_pdfs#show"
    # 検体ラベルの一括発行(複数オーダーを 1 つの PDF に)
    post "lab_labels/pdf", to: "lab_label_pdfs#batch"
    # 病理の検体ラベル(オーダー 1 件ぶん。1 ページ = 容器 1 つ)
    get "patho_labels/:order_id/pdf", to: "patho_label_pdfs#show"
    # 細菌検査の検体ラベル(オーダー 1 件ぶん。1 ページ = 容器 1 つ)
    get "micro_labels/:order_id/pdf", to: "micro_label_pdfs#show"
    # 輸血関連情報カード(患者 1 人ぶん)と自己血の採血ラベル(採血記録 1 件 = 1 枚)
    get "transfusion_cards/:patient_id/pdf", to: "transfusion_card_pdfs#show"
    get "autologous_labels/:procedure_id/pdf", to: "autologous_label_pdfs#show"
    # 処方箋(オーダー 1 件ぶん。院外は様式第2号、それ以外は院内の簡易様式)
    get "prescriptions/:order_id/pdf", to: "prescription_pdfs#show"
    # 処方箋の一括発行(複数オーダーを 1 つの PDF に)
    post "prescriptions/pdf", to: "prescription_pdfs#batch"
    # 注射箋(注射指示票)・注射ラベル。処方箋と同じくオーダー id だけを受け取る。
    get "injections/:order_id/pdf", to: "injection_pdfs#show"
    get "injection_labels/:order_id/pdf", to: "injection_label_pdfs#show"
    # 注射箋・注射ラベルの一括発行(複数オーダーを 1 つの PDF に)
    post "injections/pdf", to: "injection_pdfs#batch"
    post "injection_labels/pdf", to: "injection_label_pdfs#batch"
    # 化学療法実施計画書(1 クールぶん)・患者向けのスケジュール表。適用のヘッダ id を受け取る。
    get "regimens/:order_id/plan/pdf", to: "regimen_pdfs#plan"
    get "regimens/:order_id/schedule/pdf", to: "regimen_pdfs#schedule"
    # 外部公開用のレジメン(レジメンマスタ 1 件。患者情報なし)。マスタの id を受け取る。
    get "regimen_masters/:id/pdf", to: "regimen_master_pdfs#show"
    # 検体検査結果の報告書(DiagnosticReport 1 件ぶん)
    get "lab_results/:report_id/pdf", to: "lab_result_pdfs#show"
    # 退院時サマリー(Composition 1 件ぶん。確定したものだけ)
    get "discharge_summaries/:composition_id/pdf", to: "discharge_summary_pdfs#show"
    # DPC 様式1 の提出ファイル(FF1)。対象月(退院月)の一覧と、ファイル本体。
    get "dpc_form1", to: "dpc_form1#show"
    get "dpc_form1/file", to: "dpc_form1#file"
    # 口腔状態スナップショットの CSV(.oes)。画面が組み立てたレコードを Shift_JIS のファイルにする。
    post "oral_exam_file", to: "oral_exam_files#create"
    # 様式テンプレート(文書作成)の表示用 PDF。画面が整形した値をページ画像の上に描く。
    post "document_forms/:template_id/pdf", to: "document_form_pdfs#create"
    post "document_forms/:template_id/check", to: "document_form_pdfs#check"
  end

  # 国内マスタデータ（FHIR リソースではないプレーンな JSON REST）
  namespace :master do
    resources :hot_codes, only: %i[index show create update destroy] do
      collection { post :import }
    end
    resources :medicines, only: %i[index show create update destroy] do
      collection do
        post :import
        get :import_files
        get :codes
        get :substitutes
      end
    end
    resources :medicine_usages, only: %i[index show create update destroy] do
      collection do
        post :import
        get :categories
      end
    end
    resources :medicine_types, only: %i[index show create update destroy] do
      collection { get :options }
    end
    # 約束処方(組み合わせと量に名前を付けたもの)。構成薬はヘッダと一緒に読み書きする。
    resources :promised_prescriptions, only: %i[index show create update destroy]
    # 院内フォーミュラリ(薬効群と推奨順位)。docs/formulary-design.md
    resources :formulary_groups, only: %i[index show create update destroy]
    resources :formulary_entries, only: %i[show create update destroy] do
      collection { post :reorder }
    end
    # 薬剤チェック(相互作用・用量と患者条件)。docs/drug-check-master-design.md
    resources :drug_interactions, only: %i[index show create update destroy]
    resources :drug_dose_rules, only: %i[index show create update destroy]
    resources :drug_disease_rules, only: %i[index show create update destroy]
    resources :drug_incompatibilities, only: %i[index show create update destroy]
    resources :drug_route_rules, only: %i[index show create update destroy]
    # 薬剤群(複数の成分に名前を付けたもの)。docs/drug-group-design.md
    resources :drug_groups, only: %i[index show create update destroy] do
      collection { post :preview }
    end
    # 投与量の単位換算。配布ファイルではなく規格単位から生成 + 手動メンテするため
    # 取込ではなく generate を持つ。
    # 薬剤付加情報(施設独自の薬剤の設定。docs/lot-number-design.md)。
    resources :medicine_attributes, only: %i[index show create update destroy] do
      collection do
        get :definitions
        get :lookup
        post :import_adoption
      end
    end
    resources :medicine_dose_conversions, only: %i[index show create update destroy] do
      collection do
        post :generate
        get :unmapped
      end
    end
    resources :jlac_items, only: %i[index show create update destroy] do
      collection do
        post :import
        get :filter_options
      end
    end
    # 検体検査オーダーのマスタ群。
    resources :lab_order_items, only: %i[index show create update destroy]
    resources :lab_panel_items, only: %i[index create update destroy]
    # 検体検査の結果項目(施設マスタ)と、オーダー項目 → 結果項目の対応。
    resources :lab_result_items, only: %i[index show create update destroy]
    resources :lab_order_item_results, only: %i[index create update destroy]
    resources :lab_reference_ranges, only: %i[index create update destroy]
    resources :lab_specimens, only: %i[index show create update destroy] do
      collection do
        post :import
        get :categories
      end
    end
    resources :lab_containers, only: %i[index show create update destroy]
    resources :lab_order_item_layouts, only: %i[index show create update destroy]
    resources :lab_order_item_layout_cells, only: %i[create update destroy]
    # 放射線検査オーダーのマスタ群。
    # JJ1017 の部品コード。標準コードは取込、施設拡張コードは画面から登録する。
    resources :rad_jj1017_codes, only: %i[index create update destroy] do
      collection do
        post :import
        get :elements
        get :catalog
      end
    end
    # 頻用コード表は項目マスタの一括作成の選択元なので検索と取込だけ。
    resources :rad_frequent_codes, only: %i[index] do
      collection { post :import }
    end
    resources :rad_items, only: %i[index show create update destroy] do
      collection { post :bulk_create_from_frequent }
    end
    resources :rad_set_items, only: %i[index create update destroy]
    resources :rad_item_layouts, only: %i[index show create update destroy]
    resources :rad_item_layout_cells, only: %i[create update destroy]
    # 放射線検査で使う器材の施設マスタ。実際の製品を登録し、算定に使うレセプト電算の
    # 特定器材コードを紐付ける(配布マスタは medical_materials 側)。
    resources :rad_materials, only: %i[index show create update destroy]
    # 血液浄化器の施設マスタ。透析で選ぶ製品を登録し、算定に使う特定器材コードを紐付ける。
    resources :blood_purifiers, only: %i[index show create update destroy]
    # 実施入力用データセット。手技料・造影剤・器材の組み合わせに名前を付けて
    # 撮影項目に紐付けておく(master_rad_items.dataset_code)と、実施入力モーダルの
    # 初期明細として展開される。
    resources :rad_datasets, only: %i[index show create update destroy]
    resources :rad_dataset_details, only: %i[index create update destroy]
    # 生理検査オーダーのマスタ群。放射線と同じ構成だが、生理検査は JJ1017 に
    # 収載されていないため部品コード・頻用コードを持たず、モダリティの代わりに
    # 施設が定義する「検査種別」(physio_exam_types)を持つ。
    resources :physio_exam_types, only: %i[index show create update destroy]
    resources :physio_items, only: %i[index show create update destroy]
    resources :physio_set_items, only: %i[index create update destroy]
    resources :physio_item_layouts, only: %i[index show create update destroy]
    resources :physio_item_layout_cells, only: %i[create update destroy]
    # 実施入力用データセット。放射線と違い器材の参照先は特定保険医療材料
    # (master_medical_materials)そのもので、施設内の器材マスタは持たない。
    resources :physio_datasets, only: %i[index show create update destroy]
    resources :physio_dataset_details, only: %i[index create update destroy]
    # 内視鏡オーダーのマスタ群。生理検査と同じ構成。検査種別は JED(Japan
    # Endoscopy Database)の4区分に対応付けられる(jed_exam_category)。JED の
    # 用語そのものはマスタに持たず、Questionnaire テンプレートの選択肢に転記する。
    resources :endoscopy_exam_types, only: %i[index show create update destroy]
    resources :endoscopy_items, only: %i[index show create update destroy]
    resources :endoscopy_set_items, only: %i[index create update destroy]
    resources :endoscopy_item_layouts, only: %i[index show create update destroy]
    resources :endoscopy_item_layout_cells, only: %i[create update destroy]
    resources :endoscopy_datasets, only: %i[index show create update destroy]
    resources :endoscopy_dataset_details, only: %i[index create update destroy]
    # 処置オーダーのマスタ群。生理検査と同じ構成だが、処置には検査種別に当たる
    # 分類軸が無く、検査目的・特別指示の既定テンプレートも持たない。
    resources :treatment_items, only: %i[index show create update destroy]
    resources :management_fee_items, only: %i[index show create update destroy]
    resources :treatment_set_items, only: %i[index create update destroy]
    resources :treatment_item_layouts, only: %i[index show create update destroy]
    resources :treatment_item_layout_cells, only: %i[create update destroy]
    resources :treatment_datasets, only: %i[index show create update destroy]
    resources :treatment_dataset_details, only: %i[index create update destroy]
    # 食事オーダーのマスタ。食種(食止め・種別・主成分量を持つ)と、主食・副食形態
    # (kind 列で分けたコードのリスト)の 2 テーブル。
    # 他の部門オーダーと違いセット・レイアウト・データセット・予約枠を持たない
    # (食事はオーダー 1 件が食種 1 つを指すだけで明細も実施入力も無い)。
    resources :meal_diets, only: %i[index show create update destroy]
    resources :meal_items, only: %i[index show create update destroy]
    # 食種の種別(一般食・特別食 など)。主食には付けない 1 段の分類。
    resources :meal_categories, only: %i[index show create update destroy]
    # パターン食(術後の食上げ など、段階的に変わる食事の雛形。段階は jsonb)。
    resources :meal_patterns, only: %i[index show create update destroy]
    # 輸血製剤マスタ。食事と同じ単純編集型で、配布マスタの取込は持たない
    # (日赤の製品に配布形式の標準マスタが無いため。docs/transfusion-order-design.md §3)。
    resources :transfusion_products, only: %i[index show create update destroy]

    # 放射線治療の施設固有マスタ(docs/radiotherapy-order-design.md §3)。
    resources :radiotherapy_modalities, only: %i[index show create update destroy]
    resources :radiotherapy_techniques, only: %i[index show create update destroy]
    resources :radiotherapy_devices, only: %i[index show create update destroy]
    resources :radiotherapy_stop_reasons, only: %i[index show create update destroy]

    # クリニカルパスのバリアンスの理由(docs/clinical-pathway-design.md §7.20)。
    resources :pathway_variance_reasons, only: %i[index show create update destroy]
    # 警告(判断支援)の確認理由マスタ、発火・無視の台帳、施設の規則(docs/advisory-design.md)。
    resources :advisory_override_reasons, only: %i[index show create update destroy]
    resources :advisory_events, only: :create
    resources :advisory_rules, only: %i[index show create update destroy]
    # 施設が定義する初期値式の変数(docs/features/templates.md)。
    resources :populate_variables, only: %i[index show create update destroy]
    # 処方監査の介入種別(docs/rx-verification-design.md §4.1)。
    resources :pharmacist_intervention_types, only: %i[index show create update destroy]
    resources :line_drain_types, only: %i[index show create update destroy]
    # 植込み機器の種別と院内の製品台帳(docs/implant-device-design.md)。
    resources :implant_types, only: %i[index show create update destroy]
    resources :implant_products, only: %i[index show create update destroy] do
      collection do
        post :upsert
        get :lookup
      end
    end
    # 医療機器標準コードマスタ(GTIN → 製品)。植込み機器の lookup が引く。取込は表ごとに入れ替え。
    resources :medical_device_codes, only: [] do
      collection { post :import }
    end
    # 予防接種のワクチン種類と採用製品(docs/immunization-design.md §3)。
    resources :vaccine_types, only: %i[index show create update destroy]
    resources :vaccine_products, only: %i[index create update destroy]
    # 祝日・休診日。国民の祝日は内閣府 CSV の取込で入れ替え、休診日は画面から登録する。
    resources :holidays, only: %i[index show create update destroy] do
      collection { post :import }
    end
    resources :radiotherapy_protocols, only: %i[index show create update destroy]
    # 術式マスタ。手術オーダー(申込)の項目。処置と違いセット・レイアウト・
    # データセットのマスタは持たない(術式は検索で選び、実施入力は第2段階)。
    resources :surgery_items, only: %i[index show create update destroy]
    # 術式の種別(分類)。医科点数表 第10部の「款 → 区分」に合わせて入れ子にできる
    # (parent_code の自己参照)。生理検査の physio_exam_types に当たる分類軸。
    resources :surgery_categories, only: %i[index show create update destroy]
    # 手術室のブロックスケジュール(曜日ごとの科割り当て)。手術は予約枠を持たない
    # ので FHIR の Schedule ではなくここに置く(docs/surgery-calendar-design.md)。
    resources :surgery_room_blocks, only: %i[index show create update destroy]
    # 病棟マップのレイアウト(設備・病室・ベッドの配置)。設備は FHIR に置き場が無く、
    # 座標も Location の本来の情報ではないので backend に持つ(1 病棟 1 行)。
    resources :ward_maps, only: %i[index show create update destroy]
    # 特定器材(特定保険医療材料)と医科診療行為(手技料)。どちらもレセプト電算の
    # 配布マスタを全置換で取り込むだけで、手動メンテはしない。
    resources :medical_materials, only: %i[index] do
      collection do
        post :import
        get :import_files
        get :groups
      end
    end
    resources :medical_procedures, only: %i[index] do
      collection do
        post :import
        get :import_files
      end
    end
    # レセプト電算のコメントマスタ。医事会計へ送るコメントコードの参照用(全置換取込)。
    resources :comments, only: %i[index] do
      collection { post :import }
    end
    # コメント関連テーブル。診療行為コードに関係するコメントコードの候補(全置換取込)。
    resources :comment_relations, only: %i[index] do
      collection { post :import }
    end
    # 細菌検査オーダーのマスタ群。JANIS 由来の2つは標準コードを取込で洗い替え、
    # 画面からは施設追加分(と病原体の頻用フラグ)だけを書ける。
    resources :micro_specimen_types, only: %i[index create update destroy] do
      collection { post :import }
    end
    resources :micro_organisms, only: %i[index create update destroy] do
      collection { post :import }
    end
    # 細菌検査結果のマスタ群。JANIS 由来の2つは標準コードを取込で洗い替え、
    # 画面からは施設追加分(と抗菌薬の頻用フラグ)だけを書ける。
    resources :micro_antimicrobials, only: %i[index create update destroy] do
      collection { post :import }
    end
    resources :micro_susceptibility_methods, only: %i[index create update destroy] do
      collection { post :import }
    end
    # 独自マスタ3種(検査項目・採取部位・採取方法)。seed の初期値を画面でメンテする。
    resources :micro_order_items, only: %i[index create update destroy]
    resources :micro_collection_sites, only: %i[index create update destroy]
    resources :micro_collection_methods, only: %i[index create update destroy]
    # 病理検査オーダーのマスタ2種。JAHIS 病理・臨床細胞データ交換規約 付録-3 の
    # サンプルマスタを seed で投入し、臓器は頻用の印と施設追加分だけを画面で書ける。
    resources :patho_organs, only: %i[index create update destroy]
    resources :patho_collection_methods, only: %i[index create update destroy]
    # 患者の診療上の注意(転倒リスク・DNAR など)の区分。実体の注意は上流の
    # FHIR Flag が持ち、このマスタは選択肢と患者帯のピクトグラムを決める。
    resources :patient_cautions, only: %i[index create update destroy]
    # 口腔診査情報標準コード仕様(JDAOES)のコード表。固定の標準コード表なので読み取りだけ。
    resources :oral_exam_codes, only: %i[index]
    resources :clinical_note_titles, only: %i[index create update destroy]
    resources :insulin_scale_sets, only: %i[index create update destroy]
    resources :diseases, only: %i[index show create update destroy] do
      collection { post :import }
    end
    resources :modifiers, only: %i[index show create update destroy] do
      collection { post :import }
    end
    # 索引テーブルは検索専用(取込で全件洗い替え)のため CRUD は持たない。
    resources :disease_indexes, only: %i[index] do
      collection { post :import }
    end
    # MEDIS 看護実践用語標準マスター(看護行為編・看護観察編)。配布ファイルを
    # 取込で洗い替える読み取り専用で、CRUD は持たない。
    resources :nursing_acts, only: %i[index] do
      collection do
        post :import
        get :levels
        get :actions
      end
    end
    resources :nursing_observations, only: %i[index] do
      collection { post :import }
    end
    resources :nursing_observation_results, only: %i[index] do
      collection { post :import }
    end
    resources :nursing_units, only: %i[index] do
      collection { post :import }
    end
    # 看護計画の用語(看護診断・看護成果・看護介入)と標準看護計画(docs/nursing-care-plan-design.md)。
    resources :nursing_terms, only: %i[index show create update destroy]
    resources :nursing_standard_plans, only: %i[index show create update destroy]
    # J-FAGYアレルゲンコードも検索専用(取込で全件洗い替え)のため CRUD は持たない。
    resources :jfagy_allergens, only: %i[index] do
      collection { post :import }
    end
    # 剤形・規格・銘柄不明コード(J-FAGY医薬品領域)も検索専用(取込で全件洗い替え)。
    resources :jfagy_drugs, only: %i[index] do
      collection { post :import }
    end
    # 成分マスタ(コードの上 7 桁・上 9 桁 → 成分)。取込で全件洗い替え。
    resources :medicine_ingredients, only: %i[index] do
      collection { post :import }
    end
    # ATC 分類(2〜4 階層目)の名称。取込で全件洗い替え。
    resources :atc_classes, only: %i[index] do
      collection { post :import }
    end
    # BOM(Basic Outcome Master)のアウトカム・観察項目。検索専用(取込で全件洗い替え)。
    resources :bom_outcomes, only: %i[index] do
      collection { post :import }
      member { get :assessments }
    end
    resources :bom_assessments, only: %i[index] do
      collection { post :import }
    end
    # CTCAE(有害事象共通用語規準)v5.0 日本語訳 JCOG 版。検索専用(取込で全件洗い替え)。
    resources :ctcae_terms, only: %i[index] do
      collection do
        post :import
        get :socs
      end
    end
    # 郵便番号マスタ(日本郵便 utf_ken_all.csv)。住所補完で郵便番号から引くだけなので
    # 検索専用(取込で全件洗い替え)。
    resources :postal_codes, only: %i[index] do
      collection { post :import }
    end
    # 国公費マスタ・地単公費マスタ。公費・医療費助成の登録で公費負担者番号から引くだけなので
    # 検索専用(取込で全件洗い替え)。
    resources :national_public_expenses, only: %i[index] do
      collection { post :import }
    end
    resources :regional_public_expenses, only: %i[index] do
      collection { post :import }
    end
    # DPC 電子点数表。取込は全シートを 1 ファイルから版ごとに入れ替える(dpc_tables)。
    # ICD-10 → 診断群分類上6桁の対応表は様式1 の必須判定で引く。
    resources :dpc_tables, only: %i[index] do
      collection { post :import }
    end
    resources :dpc_icd_codes, only: %i[index]
    # K コード → 手術基幹コード(STEM7)。様式1 の手術情報の候補(取込で全件洗い替え)。
    resources :dpc_stem7_codes, only: %i[index] do
      collection { post :import }
    end
    # 看護必要度の A・C 項目に当たるレセプト電算処理システム用コード(別紙7 別表1)と A3 の除外薬剤(別表2)。
    resources :nursing_acuity_codes, only: %i[index] do
      collection { post :import }
    end
    # 診断群分類(14 桁)の判定(保存しない)と、分類・点数の閲覧。
    post "dpc/coding", to: "dpc_codings#create"
    get "dpc/classifications", to: "dpc_classifications#index"
    # シェーマ(診療記録に描き込む台紙画像)。カテゴリは parent_id の隣接リストで
    # 任意の深さの階層を持つ。
    resources :schema_categories, only: %i[index show create update destroy]
    resources :schemas, only: %i[index show create update destroy]
    # オーダーセット(よく出すオーダーのひとまとめ)。施設の参照表ではなく現場が
    # 育てる運用データだが、ログイン認証・CSRF・エラー整形を /master の基底と
    # 共有するためここに置く(docs/order-set-design.md §1.2)。
    resources :order_sets, only: %i[index show create update destroy] do
      member do
        put :entries
        post :copy
      end
    end

    # 検体検査結果の取込(JAHIS 臨床検査データ交換規約 / HL7 v2.5)。オーダーセットと
    # 同じく現場の作業データだが、認証・CSRF・エラー整形を基底と共有するためここに置く。
    resources :lab_result_imports, only: %i[index show create destroy] do
      member { post :resolve }
    end
    resources :lab_result_import_rows, only: %i[update] do
      collection { patch :bulk_update }
    end
    # チャート定義(どの項目を並べ、どのイベントを重ねるか)。患者を持たない雛形なので
    # オーダーセットと同じくここに置く(docs/patient-chart-design.md)。
    resources :chart_definitions, only: %i[index show create update destroy]
    resources :extract_queries, only: %i[index show create update destroy]
    # ダッシュボード(データ抽出の保存した条件をタイルで並べる。docs/dashboard-design.md)。
    resources :dashboards, only: %i[index show create update destroy]
    # 診療ダッシュボード(カルテ左ペインのタブをカードとして並べる。docs/clinical-dashboard-design.md)。
    resources :clinical_dashboards, only: %i[index show create update destroy]
    # 頻用病名(病名+修飾語の組み合わせ。docs/features/patient-profile.md「頻用病名」)。
    resources :favorite_conditions, only: %i[index show create update destroy]
    # 患者ごとに最初に開くチャート(ピン留め)。患者につき 1 つ、利用者の間で共有する。
    resources :patient_chart_pins, only: %i[show update destroy], param: :patient_id
    # 患者フォルダ(患者を任意の階層の分類に仕分ける。docs/patient-folder-design.md)。
    resources :patient_folders, only: %i[index show create update destroy]
    resources :patient_folder_members, only: %i[index create update destroy]
    # 掲示板(院内のお知らせ)。ホームのカードと掲示板の画面が読む。
    resources :bulletin_posts, only: %i[index show create update destroy]
    # インシデント報告(docs/incident-report-design.md)。review は医療安全管理者の確認、stats は集計の材料。
    resources :incident_reports, only: %i[index show create update destroy] do
      get :stats, on: :collection
      patch :review, on: :member
    end
    # ホームのカードの並び。ログイン中の医療従事者につき 1 つ(docs/features/home.md)。
    resource :home_layout, only: %i[show update destroy]
    # カルテ右ペインの頻用メニュー。ログイン中の医療従事者につき 1 つ(docs/features/karte.md)。
    resource :karte_pane_favorite, only: %i[show update]
    # 文書作成のテンプレートの頻用と最近。ログイン中の医療従事者 × テンプレートにつき 1 つ(docs/features/templates.md)。
    resources :document_template_usages, only: %i[index update], param: :template_code
    # 入力途中のフォームの控え。利用者 × フォーム × 患者 × 対象につき 1 つ(docs/features/karte.md)。
    resource :form_draft, only: %i[show update destroy]
    # カルテの重要日。患者と診療日につき 1 つ、利用者の間で共有する(docs/features/karte.md)。
    resources :karte_important_days, only: %i[index update destroy], param: :day
    # 看護の業務分担(日・勤務帯ごとの受け持ち)。病棟 × 日 × 勤務帯をまとめて置き換える。
    resources :nursing_assignments, only: %i[index] do
      collection { put :replace }
    end
    # 指導医グループ(研修医の記録・オーダーのカウンターサイン)。mine はログイン中の
    # 医療従事者から見た指導医・研修医(docs/countersign-design.md)。
    resources :supervisor_groups, only: %i[index show create update destroy] do
      collection { get :mine }
    end
    resources :supervisor_group_members, only: %i[create update destroy]
    # 化学療法レジメンマスタ。本体と子(適応疾患・投与ステップ・薬剤・検査基準・
    # 副作用)を 1 リクエストで読み書きする(docs/chemo-regimen-design.md)。
    resources :regimens, only: %i[index show create update destroy] do
      member { post :copy }
    end
    # クリニカルパス(施設パス)定義マスタ。本体と子(対象病名・病日・OAT ユニット・
    # 観察項目・タスク)を 1 リクエストで読み書きする(docs/clinical-pathway-design.md)。
    resources :pathways, only: %i[index show create update destroy] do
      member { post :copy }
    end
  end
end
