import { Barcode, Camera, Loader2, Search } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ExpiryTypeSelect } from "@/components/atoms/ExpiryTypeSelect";
import { ItemTypeSelect } from "@/components/atoms/ItemTypeSelect";
import { VoiceInputButton } from "@/components/atoms/VoiceInputButton";
import { AutocompleteInput } from "@/components/molecules/AutocompleteInput";
import { ImageUploader } from "@/components/molecules/ImageUploader";
import { LocationPinPicker } from "@/components/molecules/LocationPinPicker";
import { ProductLookupResult } from "@/components/molecules/ProductLookupResult";
import { QuickAddSelect } from "@/components/molecules/QuickAddSelect";
import { SimilarItemSuggestion } from "@/components/molecules/SimilarItemSuggestion";
import { BarcodeScanner } from "@/components/organisms/BarcodeScanner";
import { ExpiryDateScanner } from "@/components/organisms/ExpiryDateScanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { type ProductInfo, useBarcodeLookup } from "@/hooks/useBarcodeLookup";
import { useCreateCustomUnit, useCustomUnits, useDeleteCustomUnit } from "@/hooks/useCustomUnits";
import { useSignedItemImage } from "@/hooks/useItemImage";
import { useStoreNameSuggestions } from "@/hooks/useItemLots";
import { useItems } from "@/hooks/useItems";
import { useSignedLocationPhoto } from "@/hooks/useLocationPhoto";
import {
  checkCategoryUsage,
  checkLocationUsage,
  useCategories,
  useCreateCategory,
  useCreateStorageLocation,
  useDeleteCategory,
  useDeleteStorageLocation,
  useStorageLocations,
} from "@/hooks/useMasterData";
import { useNameSuggestions } from "@/hooks/useNameSuggestions";
import { useSpeechInput } from "@/hooks/useSpeechInput";
import { useSuggestedLocation } from "@/hooks/useSuggestedLocation";
import { clearItemFormDraft, loadItemFormDraft, saveItemFormDraft } from "@/lib/itemFormDraft";
import { findSimilarItem } from "@/lib/similarItemMatch";
import { useToast } from "@/lib/toast-context";
import {
  CONTENT_UNITS,
  DEFAULT_ITEM_TYPE,
  type ItemFormValues,
  resolveItemType,
} from "@/types/item";

const DRAFT_SAVE_DEBOUNCE_MS = 600;

interface ItemFormProps {
  defaultValues?: Partial<ItemFormValues>;
  /**
   * フォームを表示した後に判明する購入店の初期値。購入店が未入力なら一度だけ反映し、
   * ほかの入力には触れない (#1462)。
   */
  lateStoreName?: string | null;
  /**
   * 編集中のロットの ID。変わったら数量・日付・価格などロットの項目だけを defaultValues から
   * 読み直し、名前・メモ・選んだ写真などアイテムの入力は残す。
   */
  lotKey?: string;
  onSubmit: (values: ItemFormValues) => void;
  isSubmitting?: boolean;
  submitLabel?: string;
  onPendingFileChange?: (file: File | null) => void;
  onPendingImageUrlChange?: (url: string | null) => void;
  /** Called after a barcode is scanned or manually looked up */
  onBarcodeScanned?: (
    barcode: string,
    source: "db" | "api" | null,
    defaults?: Partial<ItemFormValues>,
    tagIds?: string[],
  ) => void;
  /** 読み取りや検索ではなく、手入力でバーコードが変わったときに呼ぶ（#1524）。 */
  onBarcodeEdited?: () => void;
  /** true のとき、DB ヒットした過去商品の設定を値へ引き継ぐ（新規登録フロー専用, #1106） */
  prefillFromBarcode?: boolean;
  /** 登録済みのアイテムを扱う画面で、読み取った商品名に置き換えない。 */
  keepNameOnScan?: boolean;
  /** Called when the name field loses focus with a non-empty value (#735) */
  onNameBlur?: (name: string) => void;
  /** カテゴリ・保管場所の下に差し込む追加フィールド（タグ選択など） */
  extraFields?: ReactNode;
  /**
   * #742: ロットが既に存在するアイテムを編集する場合に true を渡すと、
   * content_amount（内包量）の変更を禁止する。ロットは購入時点の
   * content_amount を基準に残量を計算するため、編集後に値を変えると
   * 既存ロットの解釈が変わり実在庫とズレてしまうため。
   */
  disableContentAmount?: boolean;
  /**
   * #672: 指定すると入力中の値をlocalStorageに下書き保存し、次回マウント時に
   * 復元/破棄を選べるようにする（ネットワーク失敗・タブ誤操作等からの救済、
   * PLANS.md §7.4）。省略時は下書き機能自体が無効（例: 既存アイテムの編集画面は
   * defaultValuesに実データが入っているため対象外）。
   */
  draftKey?: string;
  /** 前の下書きが、復元か破棄を選ばれないまま残っているか。変わるたびに呼ぶ（#1560）。 */
  onPendingDraftChange?: (isPending: boolean) => void;
  /**
   * #814: バーコード一致 or 商品名一致で過去に登録した同一商品があれば、
   * その直近の保管場所を保管場所セレクトに事前選択する（「再登録」の手間削減）。
   * 既存アイテムの編集画面では実データが既にあるため対象外、省略時はfalse。
   */
  enableLocationSuggestion?: boolean;
  /**
   * #990: name フィールド確定時に、既存アイテムとの表記揺れ・近い名前を
   * クライアント側で判定し、気づきを与える非モーダル通知を表示する。
   * 新規登録時のみを想定（編集時に対象外にするため省略時はfalse）。
   */
  enableSimilarItemSuggestion?: boolean;
  /** #990: 類似アイテム通知の「見に行く」操作時のコールバック（ナビゲーションは呼び出し側に委ねる）。 */
  onViewSimilarItem?: (itemId: string) => void;
}

/** 入力チェック対象の項目 id（画面の表示順）。最初の不備項目へのフォーカスに使う。 */
const VALIDATED_FIELD_ORDER = [
  "name",
  "units",
  "content_amount",
  "expiry_date",
  "minimum_stock",
  "days_use_after_opening",
  "unit_price",
  "reorder_threshold",
  "reorder_lead_days",
] as const;

export const ItemForm = ({
  defaultValues,
  lateStoreName,
  lotKey,
  onSubmit,
  isSubmitting,
  submitLabel,
  onPendingFileChange,
  onPendingImageUrlChange,
  onBarcodeScanned,
  onBarcodeEdited,
  prefillFromBarcode = false,
  keepNameOnScan = false,
  onNameBlur,
  extraFields,
  disableContentAmount = false,
  draftKey,
  onPendingDraftChange,
  enableLocationSuggestion = false,
  enableSimilarItemSuggestion = false,
  onViewSimilarItem,
}: ItemFormProps) => {
  const { t } = useTranslation("items");
  const { t: tc } = useTranslation("common");
  const { t: ts } = useTranslation("settings");
  const { toast } = useToast();
  const { data: categories = [] } = useCategories();
  const { data: locations = [] } = useStorageLocations();
  const { data: customUnits = [] } = useCustomUnits();
  const { data: storeNameSuggestions = [] } = useStoreNameSuggestions();
  const { lookup, isLoading: isLookingUp, error: lookupError } = useBarcodeLookup();
  const { mutateAsync: addCategory } = useCreateCategory();
  const { mutateAsync: addLocation } = useCreateStorageLocation();
  const { mutateAsync: addCustomUnit } = useCreateCustomUnit();
  const { mutateAsync: deleteCategoryMutate } = useDeleteCategory();
  const { mutateAsync: deleteLocationMutate } = useDeleteStorageLocation();
  const { mutateAsync: deleteCustomUnitMutate } = useDeleteCustomUnit();

  const [values, setValues] = useState<ItemFormValues>({
    name: defaultValues?.name ?? "",
    barcode: defaultValues?.barcode ?? "",
    category_id: defaultValues?.category_id ?? null,
    item_type: defaultValues?.item_type ?? null,
    storage_location_id: defaultValues?.storage_location_id ?? null,
    units: defaultValues?.units ?? 1,
    content_amount: defaultValues?.content_amount ?? 1,
    content_unit: defaultValues?.content_unit ?? t("defaultContentUnit"),
    opened_remaining: defaultValues?.opened_remaining ?? null,
    purchase_date: defaultValues?.purchase_date ?? "",
    expiry_date: defaultValues?.expiry_date ?? "",
    warranty_until: defaultValues?.warranty_until ?? "",
    expiry_type: defaultValues?.expiry_type ?? null,
    notes: defaultValues?.notes ?? "",
    image_path: defaultValues?.image_path ?? "",
    minimum_stock: defaultValues?.minimum_stock ?? null,
    days_use_after_opening: defaultValues?.days_use_after_opening ?? null,
    unit_price: defaultValues?.unit_price ?? null,
    store_name: defaultValues?.store_name ?? null,
    auto_reorder: defaultValues?.auto_reorder ?? false,
    reorder_threshold: defaultValues?.reorder_threshold ?? null,
    reorder_lead_days: defaultValues?.reorder_lead_days ?? null,
    pin_x: defaultValues?.pin_x ?? null,
    pin_y: defaultValues?.pin_y ?? null,
  });
  const [initialValues] = useState(values);
  /** 直前のバーコード読み取りで自動入力した値。次の読み取りで、触っていない項目を戻す。 */
  const barcodePrefillRef = useRef<Partial<ItemFormValues>>({});
  const [storeNameSettled, setStoreNameSettled] = useState(false);
  if (lateStoreName && !storeNameSettled) {
    setStoreNameSettled(true);
    if (!values.store_name) setValues({ ...values, store_name: lateStoreName });
  }
  const [unitsRaw, setUnitsRaw] = useState(String(defaultValues?.units ?? 1));
  const [contentAmountRaw, setContentAmountRaw] = useState(
    String(defaultValues?.content_amount ?? 1),
  );
  const [showScanner, setShowScanner] = useState(false);
  const [showExpiryScanner, setShowExpiryScanner] = useState(false);
  const [nameError, setNameError] = useState("");
  const [unitsError, setUnitsError] = useState("");
  const [contentAmountError, setContentAmountError] = useState("");
  const [minimumStockError, setMinimumStockError] = useState("");
  const [daysUseAfterOpeningError, setDaysUseAfterOpeningError] = useState("");
  const [unitPriceError, setUnitPriceError] = useState("");
  const [reorderThresholdError, setReorderThresholdError] = useState("");
  const [reorderLeadDaysError, setReorderLeadDaysError] = useState("");
  const [expiryDateError, setExpiryDateError] = useState("");
  // 送信を試みた後だけ、送信ボタン直上に不備のある項目の一覧を出す。
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [shownLotKey, setShownLotKey] = useState(lotKey);
  if (lotKey !== shownLotKey) {
    setShownLotKey(lotKey);
    setValues({
      ...values,
      units: defaultValues?.units ?? 1,
      opened_remaining: defaultValues?.opened_remaining ?? null,
      unit_price: defaultValues?.unit_price ?? null,
      store_name: defaultValues?.store_name ?? null,
      purchase_date: defaultValues?.purchase_date ?? "",
      expiry_date: defaultValues?.expiry_date ?? "",
    });
    setUnitsRaw(String(defaultValues?.units ?? 1));
    setUnitsError("");
    setUnitPriceError("");
    setExpiryDateError("");
  }
  const formRef = useRef<HTMLFormElement>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [barcodeImageUrl, setBarcodeImageUrl] = useState<string | null>(null);
  const [lookupResult, setLookupResult] = useState<ProductInfo | null | undefined>(undefined);
  const [lookupSource, setLookupSource] = useState<"db" | "api" | null>(null);
  // #672: マウント時に既存の下書きがあれば復元/破棄を選ばせる。ユーザーが選ぶまでは
  // 自動保存を止めておく（さもないと未決の間に空の初期値で上書きしてしまう）。
  const [pendingDraft, setPendingDraft] = useState(() =>
    draftKey ? loadItemFormDraft(draftKey) : null,
  );
  const speechInput = useSpeechInput((transcript) => {
    setValues((previous) => ({ ...previous, name: transcript }));
    setNameError("");
  });

  useEffect(() => {
    if (!draftKey || pendingDraft) return;
    const timer = setTimeout(() => {
      saveItemFormDraft(draftKey, { values, unitsRaw, contentAmountRaw });
    }, DRAFT_SAVE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draftKey, pendingDraft, values, unitsRaw, contentAmountRaw]);

  const hasPendingDraft = pendingDraft !== null;
  useEffect(() => {
    onPendingDraftChange?.(hasPendingDraft);
  }, [hasPendingDraft, onPendingDraftChange]);

  const restoreDraft = () => {
    if (!pendingDraft) return;
    setValues(pendingDraft.payload.values);
    setUnitsRaw(pendingDraft.payload.unitsRaw);
    setContentAmountRaw(pendingDraft.payload.contentAmountRaw);
    setPendingDraft(null);
  };

  const discardDraft = () => {
    if (draftKey) clearItemFormDraft(draftKey);
    setPendingDraft(null);
  };

  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  // #814: バーコード一致 or 商品名一致で見つかった過去の保管場所を、ユーザーが
  // まだ何も選んでいない間だけ保管場所セレクトの実効値として使う（setState を
  // effect 内から呼ばず、`values.storage_location_id` が空の間だけ描画・送信時に
  // フォールバックとして参照する派生値にする）。ユーザーが手動で保管場所を変更
  // したら (locationSuggestionDismissed) それ以降は提案を使わない。
  const [barcodeForSuggestion, setBarcodeForSuggestion] = useState<string | null>(null);
  const [nameForSuggestion, setNameForSuggestion] = useState<string | null>(null);
  const [locationSuggestionDismissed, setLocationSuggestionDismissed] = useState(false);
  const { data: suggestedLocationId } = useSuggestedLocation(
    { barcode: barcodeForSuggestion, name: barcodeForSuggestion ? null : nameForSuggestion },
    enableLocationSuggestion && !locationSuggestionDismissed && !values.storage_location_id,
  );
  const isLocationSuggested =
    enableLocationSuggestion &&
    !locationSuggestionDismissed &&
    !values.storage_location_id &&
    !!suggestedLocationId;
  const effectiveStorageLocationId = isLocationSuggested
    ? (suggestedLocationId ?? null)
    : values.storage_location_id;

  // #990: name 確定（blur）時点の値に対してのみ判定する。キー入力ごとに毎回
  // 計算しないことで、既存の VoiceInputButton 等と同様に入力体験を阻害しない。
  const [similarItemQueryName, setSimilarItemQueryName] = useState<string | null>(null);
  const { data: itemsForSimilarityCheck } = useItems(undefined, undefined, {
    enabled: enableSimilarItemSuggestion,
  });
  // 新規登録時のみ、登録済みの名前を候補に出して表記を揃えやすくする。
  const nameSuggestions = useNameSuggestions({ enabled: enableSimilarItemSuggestion });
  const similarItemMatch =
    enableSimilarItemSuggestion && similarItemQueryName
      ? findSimilarItem(itemsForSimilarityCheck ?? [], similarItemQueryName)
      : null;

  const { data: existingImageUrl } = useSignedItemImage(
    localPreviewUrl ? null : values.image_path || null,
  );

  const selectedLocation = locations.find((l) => l.id === effectiveStorageLocationId);
  const { data: selectedLocationPhotoUrl } = useSignedLocationPhoto(selectedLocation?.photo_path);

  // 種別（食料品 / 日用品）。values.item_type が null の間は選択中カテゴリの既定に
  // 追従し、ユーザーがセグメントを操作した時点で明示値が入って追従をやめる
  // （docs/specs/features/item-type.md）。
  const selectedCategory = categories.find((c) => c.id === values.category_id);
  const effectiveItemType = resolveItemType(values, selectedCategory);
  const isDailyGoods = effectiveItemType === "daily_goods";
  const followsCategoryDefault = (values.item_type ?? null) === null && !!selectedCategory;

  const set = <K extends keyof ItemFormValues>(field: K, value: ItemFormValues[K]) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    if (field === "name") setNameError("");
    if (field === "purchase_date" || field === "expiry_date") setExpiryDateError("");
    if (field === "barcode") {
      setLookupResult(undefined);
      setLookupSource(null);
      if (!localPreviewUrl) {
        setBarcodeImageUrl(null);
        onPendingImageUrlChange?.(null);
      }
    }
  };

  // 前の商品から自動で入った値を、別の商品に残さない（#1544）。
  const resetBarcodePrefill = () => {
    const prefill = barcodePrefillRef.current;
    barcodePrefillRef.current = {};
    const untouched = (previous: ItemFormValues) =>
      Object.fromEntries(
        (Object.keys(prefill) as (keyof ItemFormValues)[])
          .filter((key) => previous[key] === prefill[key])
          .map((key) => [key, initialValues[key]]),
      ) as Partial<ItemFormValues>;
    setValues((previous) => ({ ...previous, ...untouched(previous) }));
    const amount = prefill.content_amount;
    if (amount !== undefined) {
      setContentAmountRaw((raw) =>
        raw === String(amount) ? String(initialValues.content_amount) : raw,
      );
    }
  };

  const handleBarcodeScan = async (barcode: string) => {
    setShowScanner(false);
    set("barcode", barcode);
    setBarcodeForSuggestion(barcode);
    setLookupResult(undefined);
    setLookupSource(null);
    if (navigator.vibrate) navigator.vibrate(100);
    try {
      const result = await lookup(barcode);
      setLookupResult(result.product);
      setLookupSource(result.source);
      if (prefillFromBarcode) resetBarcodePrefill();
      const scannedName = result.product?.name;
      if (scannedName) {
        setValues((previous) =>
          keepNameOnScan && previous.name.trim() ? previous : { ...previous, name: scannedName },
        );
        setNameError("");
        barcodePrefillRef.current = { name: scannedName };
      }
      if (prefillFromBarcode && result.itemDefaults) {
        const { units: _units, ...defaults } = result.itemDefaults;
        barcodePrefillRef.current = { ...barcodePrefillRef.current, ...defaults };
        setValues((previous) => ({ ...previous, ...defaults }));
        if (result.itemDefaults.content_amount !== undefined) {
          setContentAmountRaw(String(result.itemDefaults.content_amount));
        }
      }
      // 登録済みの写真があるときは、商品画像に置き換えない（#1594）。
      if (result.product?.image_url && !localPreviewUrl && !values.image_path) {
        setBarcodeImageUrl(result.product.image_url);
        // DB ヒット時は既にStorage済みの画像なので再アップロード不要。プレビュー表示のみ。
        if (result.source !== "db") {
          onPendingImageUrlChange?.(result.product.image_url);
        }
      }
      onBarcodeScanned?.(barcode, result.source, result.itemDefaults, result.tagIds);
    } catch {
      if (prefillFromBarcode) resetBarcodePrefill();
      setLookupResult(null);
      toast(t("barcodeLookupError"), "error");
      onBarcodeScanned?.(barcode, null);
    }
  };

  const handleAddCategory = async (name: string) => {
    // ユーザーが種別セグメントを明示的に操作していたら、その種別を新しいカテゴリの
    // 既定にする（日用品を登録しながらその場でカテゴリを足したのに食料品扱いに
    // なるのを防ぐ）。実効種別（effectiveItemType）ではなく明示値を見るのは、
    // 別のカテゴリから引き継いだだけの種別を新カテゴリに焼き付けないため。
    const category = await addCategory({
      name,
      kind: values.item_type ?? DEFAULT_ITEM_TYPE,
    });
    set("category_id", category.id);
  };

  const handleAddLocation = async (name: string) => {
    const location = await addLocation({ name });
    set("pin_x", null);
    set("pin_y", null);
    set("storage_location_id", location.id);
    setLocationSuggestionDismissed(true);
  };

  const handleDeleteCategory = async (categoryId: string) => {
    const count = await checkCategoryUsage(categoryId);
    if (count > 0) throw new Error(ts("categoryInUse"));
    await deleteCategoryMutate(categoryId);
  };

  const handleDeleteLocation = async (locationId: string) => {
    const count = await checkLocationUsage(locationId);
    if (count > 0) throw new Error(ts("locationInUse"));
    await deleteLocationMutate(locationId);
  };

  // content_unit はプリセット(CONTENT_UNITS)とカスタム単位(custom_units)のマージ。
  // 値はカテゴリ/保管場所と違いid参照ではなく単位名そのもの（items.content_unitがtext列）
  // なので、既にプリセットと同名のカスタム単位があっても重複表示しないようフィルタする。
  const customUnitOptions = customUnits.filter(
    (u) => !(CONTENT_UNITS as readonly string[]).includes(u.name),
  );
  const configuredContentUnitOptions = [
    ...CONTENT_UNITS.map((u) => ({ value: u, label: u })),
    ...customUnitOptions.map((u) => ({ value: u.name, label: u.name })),
  ];
  // A deleted custom-unit row must not make an existing copied text value look
  // empty while editing an item. Keep the current value visible for this form.
  const contentUnitOptions = configuredContentUnitOptions.some(
    (option) => option.value === values.content_unit,
  )
    ? configuredContentUnitOptions
    : [...configuredContentUnitOptions, { value: values.content_unit, label: values.content_unit }];

  const handleAddCustomUnit = async (name: string) => {
    const unit = await addCustomUnit(name);
    set("content_unit", unit.name);
  };

  const handleDeleteCustomUnit = async (unitName: string) => {
    if ((CONTENT_UNITS as readonly string[]).includes(unitName)) {
      throw new Error(t("presetUnitCannotDelete"));
    }
    const unit = customUnits.find((u) => u.name === unitName);
    if (!unit) return;
    await deleteCustomUnitMutate(unit.id);
  };

  const handleImageFile = (file: File) => {
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    const url = URL.createObjectURL(file);
    setLocalPreviewUrl(url);
    setBarcodeImageUrl(null);
    onPendingImageUrlChange?.(null);
    onPendingFileChange?.(file);
  };

  const handleImageDelete = () => {
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    setLocalPreviewUrl(null);
    setBarcodeImageUrl(null);
    set("image_path", "");
    onPendingFileChange?.(null);
    onPendingImageUrlChange?.(null);
  };

  // 各項目のエラーから組み立てるため、項目を直すとその行は自動で消える。
  const validationSummary = [
    { id: "name", label: t("name"), message: nameError },
    { id: "units", label: t("units"), message: unitsError },
    { id: "content_amount", label: t("contentAmount"), message: contentAmountError },
    { id: "expiry_date", label: t("expiryDate"), message: expiryDateError },
    { id: "minimum_stock", label: t("minimumStock"), message: minimumStockError },
    {
      id: "days_use_after_opening",
      label: t("daysUseAfterOpening"),
      message: daysUseAfterOpeningError,
    },
    { id: "unit_price", label: t("unitPrice"), message: unitPriceError },
    { id: "reorder_threshold", label: t("reorderThreshold"), message: reorderThresholdError },
    { id: "reorder_lead_days", label: t("reorderLeadDays"), message: reorderLeadDaysError },
  ].filter(
    (entry) =>
      entry.message !== "" &&
      // 非表示になった欄（日用品の期限・自動補充 OFF の補充欄）は一覧に出さない。
      !(isDailyGoods && entry.id === "expiry_date") &&
      !(
        !values.auto_reorder &&
        (entry.id === "reorder_threshold" || entry.id === "reorder_lead_days")
      ),
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    // 不備のある項目を表示順に集め、最初の項目へフォーカスする。ダイアログ内では
    // 送信ボタンから離れた上部の項目のエラーが画面外になり、何が不備か分からないため。
    const invalidIds: (typeof VALIDATED_FIELD_ORDER)[number][] = [];

    if (!values.name.trim()) {
      setNameError(t("common:required"));
      invalidIds.push("name");
    }

    const parsedUnits = parseInt(unitsRaw, 10);
    if (unitsRaw.trim() === "" || isNaN(parsedUnits)) {
      setUnitsError(t("unitsRequired"));
      invalidIds.push("units");
    } else if (parsedUnits < 0) {
      setUnitsError(t("unitsPositive"));
      invalidIds.push("units");
    }

    const parsedContentAmount = Math.round(parseFloat(contentAmountRaw) * 100) / 100;
    if (contentAmountRaw.trim() === "" || isNaN(parsedContentAmount) || parsedContentAmount <= 0) {
      setContentAmountError(t("contentAmountRequired"));
      invalidIds.push("content_amount");
    }

    if (
      typeof values.minimum_stock === "number" &&
      (isNaN(values.minimum_stock) || values.minimum_stock < 0)
    ) {
      setMinimumStockError(t("minimumStockInvalid"));
      invalidIds.push("minimum_stock");
    }

    if (
      typeof values.days_use_after_opening === "number" &&
      (isNaN(values.days_use_after_opening) || values.days_use_after_opening < 1)
    ) {
      setDaysUseAfterOpeningError(t("daysUseAfterOpeningInvalid"));
      invalidIds.push("days_use_after_opening");
    }

    if (
      typeof values.unit_price === "number" &&
      (isNaN(values.unit_price) || values.unit_price < 0)
    ) {
      setUnitPriceError(t("unitPriceInvalid"));
      invalidIds.push("unit_price");
    }

    // 自動補充が OFF の間は補充欄が描画されない。見えない欄の不備で送信できなく
    // ならないよう、表示中の欄だけを検証する（日用品の期限欄も同じ）。
    const isValidNonNegative = (value: number | null | undefined) =>
      typeof value !== "number" || (!isNaN(value) && value >= 0);

    if (values.auto_reorder && !isValidNonNegative(values.reorder_threshold)) {
      setReorderThresholdError(t("reorderThresholdInvalid"));
      invalidIds.push("reorder_threshold");
    }

    if (values.auto_reorder && !isValidNonNegative(values.reorder_lead_days)) {
      setReorderLeadDaysError(t("reorderLeadDaysInvalid"));
      invalidIds.push("reorder_lead_days");
    }

    if (
      !isDailyGoods &&
      values.purchase_date &&
      values.expiry_date &&
      values.expiry_date < values.purchase_date
    ) {
      setExpiryDateError(t("expiryBeforePurchaseDate"));
      invalidIds.push("expiry_date");
    }

    setSubmitAttempted(true);
    if (invalidIds.length > 0) {
      const firstId = VALIDATED_FIELD_ORDER.find((id) => invalidIds.includes(id)) ?? invalidIds[0];
      const first = formRef.current?.querySelector<HTMLElement>(`#${firstId}`);
      first?.focus();
      first?.scrollIntoView?.({ block: "center" });
      return;
    }

    onSubmit({
      ...values,
      units: parsedUnits,
      // 0 個なら開封中の点も無い。残量を残すと DB の制約（item_lots_opened_requires_unit）に
      // 反して保存できない（#1501）。
      opened_remaining: parsedUnits === 0 ? null : values.opened_remaining,
      content_amount: parsedContentAmount,
      storage_location_id: effectiveStorageLocationId,
      barcode: values.barcode || undefined,
      purchase_date: values.purchase_date || undefined,
      // 日用品は期限を持たない。食料品として期限付きで登録済みのアイテムを
      // 日用品へ切り替えたときに、隠れた期限が残って期限アラート・カレンダーに
      // 出続けるのを防ぐため、明示的に空で送って消す。
      expiry_date: isDailyGoods ? undefined : values.expiry_date || undefined,
      expiry_type: isDailyGoods ? null : values.expiry_type,
      warranty_until: isDailyGoods ? values.warranty_until || undefined : undefined,
      // 自動補充 OFF で非表示の補充欄に不正値が残っていても、DB の制約違反にしない。
      reorder_threshold: isValidNonNegative(values.reorder_threshold)
        ? values.reorder_threshold
        : null,
      reorder_lead_days: isValidNonNegative(values.reorder_lead_days)
        ? values.reorder_lead_days
        : null,
      notes: values.notes || undefined,
      image_path: values.image_path || undefined,
    });
  };

  return (
    <>
      {showScanner && (
        <BarcodeScanner
          onScan={(barcode) => {
            void handleBarcodeScan(barcode);
          }}
          onClose={() => setShowScanner(false)}
        />
      )}

      {showExpiryScanner && (
        <ExpiryDateScanner
          onConfirm={(isoDate) => {
            set("expiry_date", isoDate);
            setShowExpiryScanner(false);
          }}
          onClose={() => setShowExpiryScanner(false)}
        />
      )}

      {pendingDraft && (
        <div
          role="status"
          className="mb-4 flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 sm:flex-row sm:items-center sm:justify-between dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
        >
          <span>{t("draftRestorePrompt")}</span>
          <div className="flex shrink-0 gap-2">
            <Button type="button" variant="outline" size="sm" onClick={discardDraft}>
              {t("draftDiscard")}
            </Button>
            <Button type="button" size="sm" onClick={restoreDraft}>
              {t("draftRestore")}
            </Button>
          </div>
        </div>
      )}

      <form ref={formRef} onSubmit={handleSubmit} className="space-y-4 pb-6">
        {/* Barcode */}
        <div className="space-y-2">
          <Label htmlFor="barcode">{t("barcode")}</Label>
          <div className="flex gap-2">
            <Input
              id="barcode"
              value={values.barcode ?? ""}
              onChange={(e) => {
                set("barcode", e.target.value);
                // #814: 手動編集でバーコード値が確定スキャン時点と食い違ったら、古い
                // バーコードに紐づいた保管場所サジェストの照会対象をクリアする。でないと
                // バーコードを消して商品名だけで入力し直しても、名前ベースのフォール
                // バックが一生ブロックされたままになる。
                setBarcodeForSuggestion(null);
                onBarcodeEdited?.();
              }}
              placeholder={t("barcodePlaceholder")}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (values.barcode) void handleBarcodeScan(values.barcode);
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => {
                if (values.barcode) void handleBarcodeScan(values.barcode);
              }}
              disabled={isLookingUp || !values.barcode}
              title={t("searchBarcode")}
              aria-label={t("searchBarcode")}
            >
              {isLookingUp ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Search className="h-4 w-4" />
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setShowScanner(true)}
              disabled={isLookingUp}
              title={t("scanBarcode")}
              aria-label={t("scanBarcode")}
            >
              <Barcode className="h-4 w-4" />
            </Button>
          </div>
        </div>

        {/* Product lookup result */}
        <ProductLookupResult
          isLoading={isLookingUp}
          product={lookupResult}
          errorType={lookupResult === null ? lookupError : null}
        />
        {lookupSource === "db" && lookupResult?.name && (
          <p className="text-xs text-muted-foreground">{t("lookupFromHistory")}</p>
        )}

        {/* Name */}
        <div className="space-y-2">
          <Label htmlFor="name">{t("name")} *</Label>
          <div className="flex items-center gap-2">
            {lookupResult?.image_url && (
              <div className="w-1/4 shrink-0">
                <img
                  src={lookupResult.image_url}
                  alt={lookupResult.name}
                  className="h-10 w-full rounded border object-contain"
                />
              </div>
            )}
            <div className="flex flex-1 min-w-0 gap-2">
              <AutocompleteInput
                id="name"
                value={values.name}
                onValueChange={(name) => set("name", name)}
                suggestions={nameSuggestions}
                onBlur={(e) => {
                  const trimmed = e.target.value.trim();
                  if (trimmed) {
                    onNameBlur?.(e.target.value);
                    setNameForSuggestion(trimmed);
                    setSimilarItemQueryName(trimmed);
                  } else {
                    // 名前欄を空にしてblurした場合、直前の一致結果を残さず
                    // サジェストを消す（#1045）。
                    setSimilarItemQueryName(null);
                  }
                }}
                placeholder={t("namePlaceholder")}
                aria-invalid={!!nameError}
                aria-describedby={nameError ? "name-error" : undefined}
              />
              <VoiceInputButton
                isSupported={speechInput.isSupported}
                isListening={speechInput.isListening}
                onStart={speechInput.start}
                label={tc("voiceInput")}
                listeningLabel={tc("voiceInputListening")}
              />
            </div>
          </div>
          {nameError && (
            <p id="name-error" className="text-sm text-destructive">
              {nameError}
            </p>
          )}
          {similarItemMatch && (
            <SimilarItemSuggestion
              matchName={similarItemMatch.name}
              onViewMatch={() => onViewSimilarItem?.(similarItemMatch.id)}
            />
          )}
        </div>

        {/* Item type: food vs daily goods (docs/specs/features/item-type.md) */}
        <div className="space-y-2">
          <Label htmlFor="item_type">{t("itemType")}</Label>
          <p id="item-type-help" className="text-xs text-muted-foreground">
            {t("itemTypeHelp")}
          </p>
          <ItemTypeSelect
            id="item_type"
            aria-describedby="item-type-help"
            value={effectiveItemType}
            onChange={(value) => set("item_type", value)}
          />
          {followsCategoryDefault && (
            <p className="text-xs text-muted-foreground">{t("itemTypeFollowsCategoryHint")}</p>
          )}
        </div>

        {/* Category */}
        <div className="space-y-2">
          <Label htmlFor="category_id">{t("category")}</Label>
          <QuickAddSelect
            id="category_id"
            value={values.category_id ?? ""}
            onChange={(value) => set("category_id", value || null)}
            options={categories.map((c) => ({ value: c.id, label: c.name, icon: c.icon }))}
            placeholder={t("categoryPlaceholder")}
            onAdd={handleAddCategory}
            onDelete={handleDeleteCategory}
            addLabel={t("addCategory")}
            confirmLabel={t("common:confirm")}
            cancelLabel={t("common:cancel")}
            addErrorMessage={t("addError")}
          />
        </div>

        {/* Storage Location */}
        <div className="space-y-2">
          <Label htmlFor="storage_location_id">{t("storageLocation")}</Label>
          <QuickAddSelect
            id="storage_location_id"
            value={effectiveStorageLocationId ?? ""}
            onChange={(value) => {
              if (value !== effectiveStorageLocationId) {
                set("pin_x", null);
                set("pin_y", null);
              }
              set("storage_location_id", value || null);
              setLocationSuggestionDismissed(true);
            }}
            options={locations.map((l) => ({ value: l.id, label: l.name, icon: l.icon }))}
            placeholder={t("storageLocationPlaceholder")}
            onAdd={handleAddLocation}
            onDelete={handleDeleteLocation}
            addLabel={t("addStorageLocation")}
            confirmLabel={t("common:confirm")}
            cancelLabel={t("common:cancel")}
            addErrorMessage={t("addError")}
          />
          {isLocationSuggested && (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {t("suggestedLocationHint")}
            </p>
          )}
          {selectedLocationPhotoUrl && (
            <LocationPinPicker
              photoUrl={selectedLocationPhotoUrl}
              value={
                values.pin_x !== null &&
                values.pin_x !== undefined &&
                values.pin_y !== null &&
                values.pin_y !== undefined
                  ? { x: values.pin_x, y: values.pin_y }
                  : null
              }
              onChange={(pos) => {
                set("pin_x", pos?.x ?? null);
                set("pin_y", pos?.y ?? null);
              }}
            />
          )}
        </div>

        {extraFields}

        {/* Quantity (units × content_amount content_unit) */}
        <div className="space-y-2">
          <Label htmlFor="units">{t("units")}</Label>
          <div className="flex items-center gap-2">
            <Input
              id="units"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={unitsRaw}
              onChange={(e) => {
                const raw = e.target.value;
                if (!/^\d*$/.test(raw)) return;
                setUnitsRaw(raw);
                const parsed = parseInt(raw, 10);
                if (raw !== "" && !isNaN(parsed) && parsed < 0) {
                  setUnitsError(t("unitsPositive"));
                } else {
                  setUnitsError("");
                }
                if (raw !== "") set("units", parsed);
              }}
              className="w-24"
              aria-invalid={!!unitsError}
              aria-describedby={unitsError ? "units-error" : undefined}
            />
            <span className="text-sm text-muted-foreground">{t("unitsLabel")}</span>
          </div>
          {unitsError && (
            <p id="units-error" className="text-sm text-destructive">
              {unitsError}
            </p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="content_amount">{t("contentAmount")}</Label>
            <Input
              id="content_amount"
              type="text"
              inputMode="decimal"
              value={contentAmountRaw}
              onChange={(e) => {
                const raw = e.target.value;
                if (!/^\d*\.?\d*$/.test(raw)) return;
                setContentAmountRaw(raw);
                setContentAmountError("");
                const num = parseFloat(raw);
                if (!isNaN(num) && num > 0) set("content_amount", num);
              }}
              disabled={disableContentAmount}
              aria-invalid={!!contentAmountError}
              aria-describedby={
                contentAmountError
                  ? "content-amount-error"
                  : disableContentAmount
                    ? "content-amount-locked-hint"
                    : undefined
              }
            />
            {contentAmountError && (
              <p id="content-amount-error" className="text-sm text-destructive">
                {contentAmountError}
              </p>
            )}
            {!contentAmountError && disableContentAmount && (
              <p id="content-amount-locked-hint" className="text-sm text-muted-foreground">
                {t("contentAmountLockedHint")}
              </p>
            )}
          </div>
          <div className="space-y-2">
            <Label htmlFor="content_unit">{t("contentUnit")}</Label>
            <QuickAddSelect
              id="content_unit"
              value={values.content_unit}
              onChange={(value) => set("content_unit", value)}
              options={contentUnitOptions}
              allowClear={false}
              clearSelectionOnDelete={false}
              onAdd={handleAddCustomUnit}
              onDelete={handleDeleteCustomUnit}
              addLabel={t("addUnit")}
              confirmLabel={t("common:confirm")}
              cancelLabel={t("common:cancel")}
              addErrorMessage={t("addError")}
            />
          </div>
        </div>

        {/* Purchase / Expiry dates.
            日用品（isDailyGoods）は期限を持たないため期限側の欄自体を出さない。
            購入日は日用品でも意味があるので残す（docs/specs/features/item-type.md）。 */}
        <div className={isDailyGoods ? "space-y-2" : "grid grid-cols-2 gap-4"}>
          <div className="space-y-2">
            <Label htmlFor="purchase_date">{t("purchaseDate")}</Label>
            <Input
              id="purchase_date"
              type="date"
              value={values.purchase_date ?? ""}
              onChange={(e) => set("purchase_date", e.target.value)}
            />
          </div>
          {isDailyGoods && (
            <div className="space-y-2">
              <Label htmlFor="warranty_until">{t("warrantyUntil")}</Label>
              <Input
                id="warranty_until"
                type="date"
                value={values.warranty_until ?? ""}
                onChange={(e) => set("warranty_until", e.target.value)}
              />
              <p className="text-xs text-muted-foreground">{t("warrantyPhotoHelp")}</p>
            </div>
          )}
          {!isDailyGoods && (
            <div className="space-y-2">
              <Label htmlFor="expiry_date">{t("expiryDate")}</Label>
              <div className="flex gap-2">
                <Input
                  id="expiry_date"
                  type="date"
                  value={values.expiry_date ?? ""}
                  onChange={(e) => set("expiry_date", e.target.value)}
                  aria-invalid={!!expiryDateError}
                  aria-describedby={expiryDateError ? "expiry-date-error" : undefined}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={() => setShowExpiryScanner(true)}
                  title={t("expiryScanButtonTitle")}
                  aria-label={t("expiryScanButtonTitle")}
                >
                  <Camera className="h-4 w-4" />
                </Button>
              </div>
              {expiryDateError && (
                <p id="expiry-date-error" className="text-sm text-destructive">
                  {expiryDateError}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Expiry type: best-before (quality) vs use-by (safety), #714 */}
        {!isDailyGoods && (
          <div className="space-y-2">
            <Label>{t("expiryType")}</Label>
            <p id="expiry-type-help" className="text-xs text-muted-foreground">
              {t("expiryTypeHelp")}
            </p>
            <ExpiryTypeSelect
              value={values.expiry_type ?? null}
              onChange={(value) => set("expiry_type", value)}
            />
          </div>
        )}

        {/* Notes */}
        <div className="space-y-2">
          <Label htmlFor="notes">{t("notes")}</Label>
          <Textarea
            id="notes"
            value={values.notes ?? ""}
            onChange={(e) => set("notes", e.target.value)}
            placeholder={t("notesPlaceholder")}
            rows={3}
          />
        </div>

        {/* Minimum stock */}
        <div className="space-y-2">
          <Label htmlFor="minimum_stock">{t("minimumStock")}</Label>
          <p id="minimum-stock-help" className="text-xs text-muted-foreground">
            {t("minimumStockHelp")}
          </p>
          <Input
            id="minimum_stock"
            type="number"
            min={0}
            className="w-28"
            value={values.minimum_stock ?? ""}
            placeholder="—"
            onChange={(e) => {
              const v = e.target.value;
              if (v === "") {
                set("minimum_stock", null);
                setMinimumStockError("");
                return;
              }
              const parsed = parseInt(v, 10);
              set("minimum_stock", isNaN(parsed) ? null : parsed);
              setMinimumStockError(!isNaN(parsed) && parsed < 0 ? t("minimumStockInvalid") : "");
            }}
            aria-invalid={!!minimumStockError}
            aria-describedby={
              minimumStockError ? "minimum-stock-help minimum-stock-error" : "minimum-stock-help"
            }
          />
          {minimumStockError && (
            <p id="minimum-stock-error" className="text-sm text-destructive">
              {minimumStockError}
            </p>
          )}
        </div>

        {/* Days to use after opening (#752) */}
        <div className="space-y-2">
          <Label htmlFor="days_use_after_opening">{t("daysUseAfterOpening")}</Label>
          <p id="days-use-after-opening-help" className="text-xs text-muted-foreground">
            {t("daysUseAfterOpeningHelp")}
          </p>
          <Input
            id="days_use_after_opening"
            type="number"
            min={1}
            className="w-28"
            value={values.days_use_after_opening ?? ""}
            placeholder="—"
            onChange={(e) => {
              const v = e.target.value;
              if (v === "") {
                set("days_use_after_opening", null);
                setDaysUseAfterOpeningError("");
                return;
              }
              const parsed = parseInt(v, 10);
              set("days_use_after_opening", isNaN(parsed) ? null : parsed);
              setDaysUseAfterOpeningError(
                !isNaN(parsed) && parsed < 1 ? t("daysUseAfterOpeningInvalid") : "",
              );
            }}
            aria-invalid={!!daysUseAfterOpeningError}
            aria-describedby={
              daysUseAfterOpeningError
                ? "days-use-after-opening-help days-use-after-opening-error"
                : "days-use-after-opening-help"
            }
          />
          {daysUseAfterOpeningError && (
            <p id="days-use-after-opening-error" className="text-sm text-destructive">
              {daysUseAfterOpeningError}
            </p>
          )}
        </div>

        {/* Unit price */}
        <div className="space-y-2">
          <Label htmlFor="unit_price">{t("unitPrice")}</Label>
          <p id="unit-price-help" className="text-xs text-muted-foreground">
            {t("unitPriceHelp")}
          </p>
          <div className="flex items-center gap-2">
            <Input
              id="unit_price"
              type="number"
              min={0}
              step={1}
              className="w-28"
              value={values.unit_price ?? ""}
              placeholder="—"
              onChange={(e) => {
                const v = e.target.value;
                if (v === "") {
                  set("unit_price", null);
                  setUnitPriceError("");
                  return;
                }
                const parsed = parseInt(v, 10);
                set("unit_price", isNaN(parsed) ? null : parsed);
                setUnitPriceError(!isNaN(parsed) && parsed < 0 ? t("unitPriceInvalid") : "");
              }}
              aria-invalid={!!unitPriceError}
              aria-describedby={
                unitPriceError ? "unit-price-help unit-price-error" : "unit-price-help"
              }
            />
            <span className="text-sm text-muted-foreground">{t("unitPriceSuffix")}</span>
          </div>
          {unitPriceError && (
            <p id="unit-price-error" className="text-sm text-destructive">
              {unitPriceError}
            </p>
          )}
        </div>

        {/* Store name */}
        <div className="space-y-2">
          <Label htmlFor="store_name">{t("storeName")}</Label>
          <Input
            id="store_name"
            type="text"
            list="store-name-suggestions"
            value={values.store_name ?? ""}
            placeholder={t("storeNamePlaceholder")}
            onChange={(e) => {
              setStoreNameSettled(true);
              set("store_name", e.target.value === "" ? null : e.target.value);
            }}
          />
          <datalist id="store-name-suggestions">
            {storeNameSuggestions.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>

        {/* Auto reorder */}
        <div className="space-y-2 rounded-lg border p-4">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={values.auto_reorder}
              onChange={(e) => {
                set("auto_reorder", e.target.checked);
                if (!e.target.checked) {
                  setReorderThresholdError("");
                  setReorderLeadDaysError("");
                }
              }}
              className="rounded"
            />
            {t("autoReorder")}
          </label>
          <p className="text-xs text-muted-foreground">{t("autoReorderHelp")}</p>
          {values.auto_reorder && (
            <div className="space-y-2 pl-6">
              <Label htmlFor="reorder_threshold">{t("reorderThreshold")}</Label>
              <p id="reorder-threshold-help" className="text-xs text-muted-foreground">
                {t("reorderThresholdHelp")}
              </p>
              <Input
                id="reorder_threshold"
                type="number"
                min={0}
                className="w-28"
                value={values.reorder_threshold ?? ""}
                placeholder="0"
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "") {
                    set("reorder_threshold", null);
                    setReorderThresholdError("");
                    return;
                  }
                  const parsed = parseInt(v, 10);
                  set("reorder_threshold", isNaN(parsed) ? null : parsed);
                  setReorderThresholdError(
                    !isNaN(parsed) && parsed < 0 ? t("reorderThresholdInvalid") : "",
                  );
                }}
                aria-invalid={!!reorderThresholdError}
                aria-describedby={
                  reorderThresholdError
                    ? "reorder-threshold-help reorder-threshold-error"
                    : "reorder-threshold-help"
                }
              />
              {reorderThresholdError && (
                <p id="reorder-threshold-error" className="text-sm text-destructive">
                  {reorderThresholdError}
                </p>
              )}

              <Label htmlFor="reorder_lead_days">{t("reorderLeadDays")}</Label>
              <p id="reorder-lead-days-help" className="text-xs text-muted-foreground">
                {t("reorderLeadDaysHelp")}
              </p>
              <Input
                id="reorder_lead_days"
                type="number"
                min={0}
                className="w-28"
                value={values.reorder_lead_days ?? ""}
                placeholder={t("reorderLeadDaysPlaceholder")}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "") {
                    set("reorder_lead_days", null);
                    setReorderLeadDaysError("");
                    return;
                  }
                  const parsed = parseInt(v, 10);
                  set("reorder_lead_days", isNaN(parsed) ? null : parsed);
                  setReorderLeadDaysError(
                    !isNaN(parsed) && parsed < 0 ? t("reorderLeadDaysInvalid") : "",
                  );
                }}
                aria-invalid={!!reorderLeadDaysError}
                aria-describedby={
                  reorderLeadDaysError
                    ? "reorder-lead-days-help reorder-lead-days-error"
                    : "reorder-lead-days-help"
                }
              />
              {reorderLeadDaysError && (
                <p id="reorder-lead-days-error" className="text-sm text-destructive">
                  {reorderLeadDaysError}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Image */}
        <div className="space-y-2">
          <Label>{t("image")}</Label>
          <ImageUploader
            previewUrl={localPreviewUrl ?? barcodeImageUrl ?? existingImageUrl}
            onFile={handleImageFile}
            onDelete={
              values.image_path || localPreviewUrl || barcodeImageUrl
                ? handleImageDelete
                : undefined
            }
          />
        </div>

        {submitAttempted && validationSummary.length > 0 && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
          >
            <p className="font-medium">{t("validationSummaryTitle")}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {validationSummary.map(({ id, label, message }) => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="underline underline-offset-2"
                    onClick={(e) => {
                      e.preventDefault();
                      const el = formRef.current?.querySelector<HTMLElement>(`#${id}`);
                      el?.focus();
                      el?.scrollIntoView?.({ block: "center" });
                    }}
                  >
                    {label}
                  </a>
                  : {message}
                </li>
              ))}
            </ul>
          </div>
        )}

        <Button type="submit" disabled={isSubmitting} className="w-full">
          {isSubmitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {submitLabel ?? t("common:save")}
        </Button>
      </form>
    </>
  );
};
