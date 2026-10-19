import { ITEMS, GRADES, getItemIconUrl } from '../../data/items.js';
import { renderSelectedItems } from '../../components/select/select.js';
import { appendReloadBtn, injectReloadBtnStyles } from '../../components/reloadBtn/reloadBtn.js';
import { pageDocument, pageWindow } from '../../utils/env.js';
import type { ItemBase } from '../../data/items.js';
import type { ItemTooltipSlot, MakeItemIconLinkParams } from '../../components/tooltip/tooltip.js';

export { getItemIconUrl };

type ItemIconLinkFn = (params: MakeItemIconLinkParams) => HTMLElement;
type RenderSelectedItemsFn = typeof renderSelectedItems;
type AppendReloadBtnFn = typeof appendReloadBtn;

type CartGradeCampaignRule = {
    itemId: number | number[];
    campaign: string;
    item?: Partial<ItemBase>;
};

export interface CartItem {
    title: string;
    count: number;
    date: Date;
    itemId: string;
    campaign: string;
    disabled: boolean;
    timerText: string;
}

export interface CartCharacter {
    name: string;
    server: string;
    value: string;
    enabled: boolean;
}

interface CartPopupButton {
    label: string;
    icon: string;
    action: (() => void | Promise<void>) | null;
}

interface CartPopupParams {
    title: string;
    body: string;
    buttons: CartPopupButton[];
}

interface CartUIDeps {
    makeItemIconLink: ItemIconLinkFn;
    renderSelectedItems?: RenderSelectedItemsFn;
    appendReloadBtn?: AppendReloadBtnFn;
    fetchText: (url: string) => Promise<string>;
    getUidFromCheckUser: () => Promise<string>;
}

interface InitCartDeps extends Required<Pick<CartUIDeps, 'makeItemIconLink' | 'fetchText' | 'getUidFromCheckUser'>> {
    injectItemIconStyles: () => void;
    injectSelectedItemsStyles: () => void;
    injectCartStyles: () => void;
}

let removeCartPopupClickHandler: (() => void) | null = null;

/**
 * Нормализует название предмета из таблицы корзины.
 * @param {string} itemName
 * @returns {string}
 */
export const normalizeCartItemName = (itemName: string): string => (
    (itemName || '').trim().replace(/\*$/, '').trim().toLowerCase().replace(/\bc\b/g, 'с').replace(/\s+/g, ' ')
);

/**
 * Пытается определить грейд предмета по названию из таблицы корзины.
 * @param {string} itemName
 * @returns {number|null}
 */
export const inferGradeFromCartItemName = (itemName: string): number | null => {
    const normalized = normalizeCartItemName(itemName);
    if (!normalized) return null;

    for (let grade = GRADES.length - 1; grade >= 0; grade--) {
        const patterns = GRADES[grade].cartNamePatterns || [];
        if (patterns.some(pattern => pattern.test(normalized))) return grade;
    }

    return null;
};

export const CART_GRADE_BY_CAMPAIGN: CartGradeCampaignRule[] = [
    {
        itemId: 34981, // Детеныш Гартарейн
        campaign: 'Подарки за слияние серверов',
    },
    {
        itemId: 46695, // Белоснежный олененок
        campaign: 'С Днем рождения, ArcheAge!',
    },
    {
        itemId: 50914, // Рубиновый эликсир
        campaign: 'Игра стоит свеч',
    },
    {
        itemId: 46701, // Снежный кабаненок
        campaign: 'Счастливого 2025 года!',
    },
    {
        itemId: [
            45880, 45881, 45882, 45883, 45884, 45885, 45886, // эрнардский мнемоник
            45985, 45986, 45987, 45988, 45989, 45990, 45991, // смотритель тайных архивов
            45887, 45888, 45889, 45890, 47047, 47048, 47049, // заклинатель гримуаров
            47043, 47044, 47045, 47046, 45891, 45892, 45893, // укротитель гримуаров
            45894, 45895, 45896, 45897, 45898, 45899, 45900, // эрнардский архивариус
        ],
        campaign: 'Марафон героев, руру',
        item: { grade: 12 },
    },
    {
        itemId: [34684, 34685], // укрепленный аргенитовый кларнет/лютня
        campaign: 'Неверинский марафон героев',
        item: { grade: 8 },
    },
    {
        itemId: [34701, 34702], // зеркальный аргенитовый кларнет/лютня
        campaign: 'Марафон героев – крепкий орешек',
        item: { grade: 12 },
    },
];

/**
 * Пытается определить грейд предмета по названию акции в корзине.
 * @param {ItemBase} item
 * @param {string} campaign
 * @returns {number|null}
 */
export const inferGradeFromCartCampaign = (item: ItemBase, campaign: string): number | null => {
    const normalizedCampaign = normalizeCartItemName(campaign);
    if (!normalizedCampaign) return null;

    const rule = CART_GRADE_BY_CAMPAIGN.find(entry => {
        const itemIds = Array.isArray(entry.itemId) ? entry.itemId : [entry.itemId];
        if (!itemIds.includes(item.id)) return false;

        const normalizedRuleCampaign = normalizeCartItemName(entry.campaign);
        return normalizedRuleCampaign && normalizedCampaign.includes(normalizedRuleCampaign);
    });

    return rule?.item?.grade ?? null;
};

const getCartItemSearchName = (item: ItemBase): string => item.searchName?.trim() || item.name || '';

/** Убирает конечное количество вида "(х30)", " (x3)", "(× 5)" или "(30 шт.)". */
export const stripCountFromCartItemName = (itemName: string): string => (
    normalizeCartItemName(itemName).replace(/\s*\(\s*(?:[xх×]\s*\d+|\d+\s*\u0448\u0442\.?)\s*\)\s*$/, '').trim()
);

const getCartItemNameVariants = (itemName: string): string[] => {
    const normalized = normalizeCartItemName(itemName);
    const normalizedWithoutCount = stripCountFromCartItemName(itemName);

    return [...new Set([
        normalized,
        stripGradeFromCartItemName(normalized),
        normalizedWithoutCount,
        stripGradeFromCartItemName(normalizedWithoutCount),
    ])];
};

const findItemFromCartCampaign = (itemName: string, campaign: string): ItemBase | null => {
    const normalizedCampaign = normalizeCartItemName(campaign);
    if (!normalizedCampaign) return null;

    const normalizedNames = new Set(getCartItemNameVariants(itemName));

    for (const rule of CART_GRADE_BY_CAMPAIGN) {
        // Массив задает группу предметов для назначения грейда, число - точный предмет кампании.
        if (Array.isArray(rule.itemId)) continue;

        const normalizedRuleCampaign = normalizeCartItemName(rule.campaign);
        if (!normalizedRuleCampaign || !normalizedCampaign.includes(normalizedRuleCampaign)) continue;

        const item = ITEMS[rule.itemId];
        if (item && normalizedNames.has(normalizeCartItemName(getCartItemSearchName(item)))) return item;
    }

    return null;
};

/**
 * Убирает грейдовую часть из названия предмета корзины для поиска базового имени в ITEMS.
 * @param {string} itemName
 * @returns {string}
 */
export const stripGradeFromCartItemName = (itemName: string): string => {
    let normalized = normalizeCartItemName(itemName);
    if (!normalized) return '';

    for (const grade of GRADES) {
        for (const pattern of grade.cartNamePatterns || []) {
            normalized = normalized.replace(pattern, '');
        }
    }

    return normalized.trim();
};

/**
 * Возвращает предмет с грейдом, выведенным из названия корзины, если в ITEMS грейд не задан.
 * @param {ItemBase} item
 * @param {string} itemName
 * @param {string} [campaign]
 * @returns {ItemBase}
 */
export const withInferredCartGrade = (item: ItemBase, itemName: string, campaign = ''): ItemBase => {
    if (item.grade != null) return item;

    const inferredGrade = inferGradeFromCartItemName(itemName) ?? inferGradeFromCartCampaign(item, campaign);
    return {
        ...item,
        ...(inferredGrade == null ? {} : { grade: inferredGrade }),
        ...(inferredGrade == null ? {} : { isGradeInferred: true }),
    };
};

/**
 * Находит предмет в ITEMS сначала по searchName, затем по name у предметов без searchName.
 * @param {string} itemName
 * @param {string} [campaign]
 * @returns {ItemBase|null}
 */
export const findItemByName = (itemName: string, campaign = ''): ItemBase | null => {
    const targetNames = getCartItemNameVariants(itemName);
    const campaignItem = findItemFromCartCampaign(itemName, campaign);

    if (campaignItem) return withInferredCartGrade(campaignItem, itemName, campaign);

    const items = Object.values(ITEMS);
    for (const targetName of targetNames) {
        for (const item of items) {
            if (!item.searchName?.trim()) continue;
            if (normalizeCartItemName(item.searchName) === targetName) {
                return withInferredCartGrade(item, itemName, campaign);
            }
        }
    }

    for (const targetName of targetNames) {
        for (const item of items) {
            if (item.searchName?.trim()) continue;
            if (normalizeCartItemName(item.name || '') === targetName) {
                return withInferredCartGrade(item, itemName, campaign);
            }
        }
    }

    return null;
};

export interface CartTooltipItemContext {
    itemId: number;
    slot?: ItemTooltipSlot;
}

export const getCartTooltipItemContext = (itemName: string, campaign = '', count?: number): CartTooltipItemContext | null => {
    const item = findItemByName(itemName, campaign);
    if (!item) return null;

    const campaignRule = CART_GRADE_BY_CAMPAIGN.find(rule => {
        const itemIds = Array.isArray(rule.itemId) ? rule.itemId : [rule.itemId];
        return itemIds.includes(item.id)
            && normalizeCartItemName(campaign).includes(normalizeCartItemName(rule.campaign));
    });
    const inferredGrade = ITEMS[item.id]?.grade == null
        ? inferGradeFromCartItemName(itemName) ?? campaignRule?.item?.grade
        : null;
    const contextualItem = {
        ...(campaignRule?.item || {}),
        ...(inferredGrade == null ? {} : { grade: inferredGrade, isGradeInferred: true }),
    };
    const slot: ItemTooltipSlot = {
        ...(Object.keys(contextualItem).length ? { item: contextualItem } : {}),
        ...(count != null ? { count } : {}),
    };
    return { itemId: item.id, ...(Object.keys(slot).length ? { slot } : {}) };
};

/**
 * Парсит строки таблицы корзины из DOM.
 * @param {Element} layout - Корневой элемент .cart_layout
 * @returns {CartItem[]}
 */
export const parseCartItems = (layout: Element): CartItem[] => {
    const rows = layout.querySelectorAll('.js-cart-item');
    const items: CartItem[] = [];

    for (const row of rows) {
        const checkbox = row.querySelector<HTMLInputElement>('input[data-item]');
        if (!checkbox) continue;

        const nameCell = row.querySelector('.js-cart-item-name');
        const title = nameCell?.textContent?.trim() || '';

        const countCell = row.querySelector('td:last-child');
        const countText = (countCell?.textContent?.trim() || '1').replace(/[^\d]/g, '');
        const count = parseInt(countText, 10) || 1;

        const dateCell = row.querySelector('td:first-child');
        const dateStr = dateCell?.textContent?.trim() || '';
        const dp = dateStr.match(/^(\d{2}):(\d{2}):(\d{2})\s+(\d{2})\.(\d{2})\.(\d{4})$/);
        const date = dp ? new Date(+dp[6], +dp[5] - 1, +dp[4], +dp[1], +dp[2], +dp[3]) : new Date(dateStr);

        const itemId = checkbox.getAttribute('data-item') || '';

        const campaignCell = row.querySelector('td:nth-child(3)');
        // Текст акции — всё до input; текст таймера — после input
        let campaign = '';
        let timerText = '';
        if (campaignCell) {
            for (const node of campaignCell.childNodes) {
                if (node === checkbox) continue;
                const t = (node.textContent || '').trim();
                if (!t) continue;
                if (t.startsWith('(') && t.includes('мин.')) {
                    timerText = t;
                } else {
                    campaign = t;
                }
            }
        }

        const disabled = row.classList.contains('js-disabled');

        items.push({ title, count, date, itemId, campaign, disabled, timerText });
    }

    return items;
};

/**
 * Парсит персонажей из DOM.
 * @param {Element} layout - Корневой элемент .cart_layout
 */
export const parseCartCharacters = (layout: Element): CartCharacter[] => {
    const labels = layout.querySelectorAll('.char_select label');
    const chars: CartCharacter[] = [];

    for (const label of labels) {
        const radio = label.querySelector<HTMLInputElement>('input[name="shard_char"]');
        if (!radio) continue;

        const name = label.querySelector('.name')?.textContent?.trim() || '';
        const server = label.querySelector('.info')?.textContent?.trim() || '';
        const value = radio.value || '';
        const enabled = !radio.disabled;

        if (!enabled) continue; // Пропускаем "Нет персонажа"

        chars.push({ name, server, value, enabled });
    }

    return chars;
};

/**
 * Создаёт строку таблицы для предмета корзины.
 * @param {CartItem} cartItem
 * @param {Function} makeItemIconLink
 */
export const makeCartRow = (cartItem: CartItem, makeItemIconLink: ItemIconLinkFn): HTMLTableRowElement => {
    const tr = pageDocument.createElement('tr');
    tr.className = 'item';
    if (cartItem.disabled) tr.classList.add('disabled');

    // Ячейка: дата
    const tdDate = pageDocument.createElement('td');
    tdDate.className = 'gс_1';
    const d = cartItem.date;
    const pad = (n: number): string => n < 10 ? '0' + n : '' + n;
    tdDate.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
    tr.appendChild(tdDate);

    // Ячейка: количество
    const tdCount = pageDocument.createElement('td');
    tdCount.className = 'gс_4';
    tdCount.textContent = cartItem.count > 1 ? `${cartItem.count}×` : '';
    tr.appendChild(tdCount);

    // Ячейка: иконка + название
    const tdName = pageDocument.createElement('td');
    tdName.className = 'gс_2';
    const nameContainer = pageDocument.createElement('div');
    nameContainer.className = 'tm-cart-item-name';

    const tooltipItem = getCartTooltipItemContext(cartItem.title, cartItem.campaign);
    if (tooltipItem) {
        const iconEl = makeItemIconLink({
            itemId: tooltipItem.itemId,
            slot: tooltipItem.slot,
            linked: true,
            size: 'small',
        });
        nameContainer.appendChild(iconEl);
    }

    nameContainer.appendChild(pageDocument.createTextNode(cartItem.title));
    tdName.appendChild(nameContainer);

    tr.appendChild(tdName);

    // Ячейка: акция
    const tdCampaign = pageDocument.createElement('td');
    tdCampaign.className = 'gс_3';
    tdCampaign.textContent = cartItem.campaign;
    if (cartItem.disabled && cartItem.timerText) {
        const timer = pageDocument.createElement('span');
        timer.className = 'tm-cart-timer';
        timer.textContent = cartItem.timerText;
        tdCampaign.appendChild(timer);
    }
    tr.appendChild(tdCampaign);

    return tr;
};

/**
 * Показывает модальное окно в стиле сайта.
 * @param {Object} params
 * @param {string} params.title
 * @param {string} params.body - HTML-содержимое.
 * @param {{ label: string, icon: string, action: function|null }[]} params.buttons
 */
export const showCartPopup = ({ title, body, buttons }: CartPopupParams): void => {
    let src = pageDocument.getElementById('tm_cart_popup_src');
    if (!src) {
        src = pageDocument.createElement('div');
        src.id = 'tm_cart_popup_src';
        pageDocument.body.appendChild(src);
    }

    // Актуальная реализация popup_open использует исходный элемент напрямую.
    // Не скрываем его через display:none: иначе сайт создаёт popup в DOM,
    // но сохраняет скрытое состояние и пользователь его не видит.
    src.style.removeProperty('display');
    src.innerHTML = `
        <div class="main_popup_block">
            <div class="header blue">${title}</div>
            <div class="inner_cont">${body}</div>
            <div class="popup_buttons">
                ${buttons.map((button, index) =>
        `<a href="#" class="guild_button1 ${button.icon}" data-tm-btn="${index}"><em></em>${button.label}</a>`
    ).join('')}
            </div>
        </div>`;

    pageWindow.popup_open(false, 'tm_cart_popup_src');

    removeCartPopupClickHandler?.();
    const onPopupButtonClick = (event: MouseEvent): void => {
        if (!(event.target instanceof Element)) return;
        const buttonEl = event.target.closest<HTMLAnchorElement>('#popup_block a[data-tm-btn]');
        if (!buttonEl) return;

        const button = buttons[Number(buttonEl.dataset.tmBtn)];
        if (!button) return;

        event.preventDefault();
        event.stopPropagation();
        removeCartPopupClickHandler?.();
        pageWindow.popup_close();
        void button.action?.();
    };
    pageDocument.addEventListener('click', onPopupButtonClick, true);
    removeCartPopupClickHandler = () => {
        pageDocument.removeEventListener('click', onPopupButtonClick, true);
        removeCartPopupClickHandler = null;
    };
};

/**
 * Строит и инжектит полный UI корзины, используя родные классы сайта.
 * @param {CartItem[]} cartItems
 * @param {CartCharacter[]} characters
 * @param {Element} container - #mr_block_cart
 * @param {Element} origLayout - оригинальный .cart_layout для извлечения разметки персонажей
 * @param {Object} deps
 */
export const buildCartUI = (cartItems: CartItem[], characters: CartCharacter[], container: Element, origLayout: Element, deps: CartUIDeps): void => {
    void characters;
    const {
        makeItemIconLink,
        renderSelectedItems: renderSelectedItemsFn = renderSelectedItems,
        appendReloadBtn: appendReloadBtnFn = appendReloadBtn,
        fetchText,
        getUidFromCheckUser,
    } = deps;

    container.innerHTML = '';

    const layout = pageDocument.createElement('div');
    layout.className = 'cart_layout';

    const form = pageDocument.createElement('form');
    form.id = 'cart_items_form';
    form.onsubmit = () => false;

    // === Состояние ===
    /** @type {Set<string>} */
    const selectedIds = new Set<string>();
    let selectedChar = '';

    /** @type {Map<string, HTMLTableRowElement>} */
    const rowMap = new Map<string, HTMLTableRowElement>();

    // === Левая панель ===
    const left = pageDocument.createElement('div');
    left.className = 'cart_left';

    const leftHeader = pageDocument.createElement('div');
    leftHeader.className = 'guild_header2 blue';
    leftHeader.textContent = 'Список доступных предметов';
    appendReloadBtnFn(leftHeader);
    left.appendChild(leftHeader);

    const tableWrapper = pageDocument.createElement('div');
    tableWrapper.className = 'guild_tab_wrapper';

    const table = pageDocument.createElement('table');
    table.className = 'guild_tab no_lines cart_items';
    table.cellSpacing = '0';
    table.cellPadding = '0';

    const thead = pageDocument.createElement('thead');
    const headerRow = pageDocument.createElement('tr');
    for (const [cls, text] of [['gh_1', 'Дата получения'], ['gh_4', ''], ['gh_2', 'Предмет'], ['gh_3', 'Акция']] as [string, string][]) {
        const th = pageDocument.createElement('th');
        th.className = cls;
        th.textContent = text;
        headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = pageDocument.createElement('tbody');

    for (const cartItem of cartItems) {
        const tr = makeCartRow(cartItem, makeItemIconLink);
        rowMap.set(cartItem.itemId, tr);
        tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    tableWrapper.appendChild(table);
    left.appendChild(tableWrapper);

    // === Правая панель ===
    const right = pageDocument.createElement('div');
    right.className = 'cart_right';

    // Выбранные предметы
    const selectedHeader = pageDocument.createElement('div');
    selectedHeader.className = 'guild_header2 blue';
    selectedHeader.textContent = 'Список выбранных предметов';
    right.appendChild(selectedHeader);

    const selectedOuter = pageDocument.createElement('div');
    selectedOuter.className = 'tm-selected-container';
    const selectedWrap = pageDocument.createElement('div');
    selectedWrap.className = 'tm-selected-list';
    selectedOuter.appendChild(selectedWrap);
    right.appendChild(selectedOuter);

    // Персонажи — берём оригинальный блок .char_select из ответа
    const charsHeader = pageDocument.createElement('div');
    charsHeader.className = 'guild_header2 blue';
    charsHeader.textContent = 'Выберите персонажа';
    right.appendChild(charsHeader);

    const origCharSelect = origLayout.querySelector('.char_select');
    if (origCharSelect) {
        right.appendChild(origCharSelect);

        const selectCharacter = (radio: HTMLInputElement): void => {
            if (radio.disabled || !radio.value) return;
            selectedChar = radio.value;
            radio.checked = true;
            updateTransferBtn();
        };

        // Сайт может обрабатывать клик по label самостоятельно. Слушаем change
        // самого radio, чтобы состояние расширения всегда совпадало с UI сайта.
        origCharSelect.querySelectorAll<HTMLInputElement>('input[name="shard_char"]').forEach((radio) => {
            radio.addEventListener('change', () => selectCharacter(radio));
        });

        // Подгружаем аватары персонажей из char_list
        (async () => {
            try {
                const uid = await getUidFromCheckUser();
                const html = await fetchText(`/dynamic/user/?a=char_list&u=${encodeURIComponent(uid)}`);
                const doc = new DOMParser().parseFromString(html, 'text/html');

                const faceMap = new Map<string, string>();
                for (const li of doc.querySelectorAll('li[data-face]')) {
                    const name = li.querySelector('strong')?.textContent?.trim();
                    const face = li.getAttribute('data-face');
                    if (name && face) faceMap.set(name, face);
                }

                origCharSelect.querySelectorAll<HTMLLabelElement>('label.js-char').forEach((label: HTMLLabelElement) => {
                    const name = label.querySelector('.name')?.textContent?.trim();
                    const face = faceMap.get(name);
                    if (!face) return;

                    const iconDiv = label.querySelector('div');
                    if (!iconDiv) return;

                    const img = pageDocument.createElement('img');
                    img.className = 'tm-char-face';
                    img.addEventListener('load', () => {
                        img.classList.add('tm-char-face--loaded');
                        label.classList.add('tm-char-face-ready');
                    }, { once: true });
                    img.addEventListener('error', () => { img.classList.add('tm-char-face--error'); });
                    img.src = face;
                    iconDiv.appendChild(img);
                });
            } catch {
                // не критично — аватары просто не появятся
            }
        })();
    }

    // Кнопка "Передать"
    const transferBtn = pageDocument.createElement('span');
    transferBtn.className = 'guild_button1 ico_done';
    transferBtn.innerHTML = '<em></em>Передать';
    transferBtn.style.opacity = '0.5';
    right.appendChild(pageDocument.createElement('br'));
    right.appendChild(transferBtn);

    form.appendChild(left);
    form.appendChild(right);

    const clear = pageDocument.createElement('div');
    clear.className = 'clear';
    form.appendChild(clear);

    layout.appendChild(form);
    container.appendChild(layout);

    // === Логика ===

    const updateTransferBtn = (): void => {
        const enabled = selectedIds.size > 0 && !!selectedChar;
        transferBtn.style.opacity = enabled ? '' : '0.5';
        transferBtn.setAttribute('aria-disabled', String(!enabled));
    };

    const initiallySelectedChar = origCharSelect?.querySelector<HTMLInputElement>('input[name="shard_char"]:checked');
    if (initiallySelectedChar?.value) {
        selectedChar = initiallySelectedChar.value;
        updateTransferBtn();
    }

    const renderSelectedList = (): void => {
        const selectedArray = [...selectedIds].map(id => cartItems.find(i => i.itemId === id)).filter((item): item is CartItem => Boolean(item));
        renderSelectedItemsFn(selectedWrap, selectedArray, {
            emptyText: 'Выберите предметы для передачи из списка слева',
            onRemove: (cartItem) => deselectItem(cartItem.itemId),
            mapItem: (cartItem) => {
                const tooltipItem = getCartTooltipItemContext(cartItem.title, cartItem.campaign, cartItem.count);
                return {
                    iconUrl: '',
                    name: !tooltipItem && cartItem.count > 1 ? `${cartItem.title} ${cartItem.count}×` : cartItem.title,
                    itemId: tooltipItem?.itemId,
                    slot: tooltipItem?.slot,
                };
            },
        }, makeItemIconLink);
    };

    const selectItem = (id: string): void => {
        selectedIds.add(id);
        const row = rowMap.get(id);
        if (row) row.classList.add('tm-selected');
        renderSelectedList();
        updateTransferBtn();
    };

    const deselectItem = (id: string): void => {
        selectedIds.delete(id);
        const row = rowMap.get(id);
        if (row) row.classList.remove('tm-selected');
        renderSelectedList();
        updateTransferBtn();
    };

    // Клик по строке — выбрать предмет
    for (const cartItem of cartItems) {
        if (cartItem.disabled) continue;
        const row = rowMap.get(cartItem.itemId);
        if (!row) continue;

        row.addEventListener('click', (e: MouseEvent) => {
            if (e.target instanceof Element && e.target.closest('a')) return;
            if (selectedIds.has(cartItem.itemId)) return;
            selectItem(cartItem.itemId);
        });
    }

    // Кнопка "Передать" — подтверждение + отправка
    transferBtn.addEventListener('click', () => {
        if (selectedIds.size === 0 || !selectedChar) {
            showCartPopup({
                title: 'Выберите получателя',
                body: '<p>Выберите хотя бы один предмет и персонажа, которому его нужно передать.</p>',
                buttons: [{ label: 'Ок', icon: 'ico_done', action: null }],
            });
            return;
        }

        showCartPopup({
            title: 'Вы уверены?',
            body: '<p>Предметы будут переданы выбранному персонажу</p>',
            buttons: [
                {
                    label: 'Передать',
                    icon: 'ico_done',
                    action: async () => {
                        const allIds = [...selectedIds];
                        const chunks: string[][] = [];
                        for (let i = 0; i < allIds.length; i += 5) {
                            chunks.push(allIds.slice(i, i + 5));
                        }

                        const messages: string[] = [];
                        const transferred: string[] = [];

                        try {
                            for (const chunk of chunks) {
                                const fd = new FormData();
                                for (const id of chunk) {
                                    fd.append(`items[${id}]`, 'on');
                                }
                                fd.append('shard_char', selectedChar);

                                const res = await fetch('/dynamic/cart/?a=item_process', {
                                    method: 'POST',
                                    body: fd,
                                });
                                const json = await res.json();

                                if (json.result === 1) {
                                    transferred.push(...chunk);
                                    if (json.msg) messages.push(json.msg);
                                } else {
                                    showCartPopup({
                                        title: 'Ошибка',
                                        body: `<p>${json.msg || 'Неизвестная ошибка'}</p>`,
                                        buttons: [{ label: 'Ок', icon: 'ico_done', action: null }],
                                    });
                                    break;
                                }
                            }

                            for (const id of transferred) {
                                const row = rowMap.get(id);
                                if (row) row.remove();
                                rowMap.delete(id);
                                selectedIds.delete(id);
                                const idx = cartItems.findIndex(i => i.itemId === id);
                                if (idx !== -1) cartItems.splice(idx, 1);
                            }
                            renderSelectedList();
                            updateTransferBtn();

                            if (messages.length > 0) {
                                const body = messages
                                    .flatMap(m => m.split('&nbsp;'))
                                    .filter(Boolean)
                                    .join('<br/>');
                                showCartPopup({
                                    title: 'Результат передачи',
                                    body: `<p>${body}</p>`,
                                    buttons: [{ label: 'Ок', icon: 'ico_done', action: null }],
                                });
                            }
                        } catch (e: unknown) {
                            showCartPopup({
                                title: 'Ошибка',
                                body: `<p>Не удалось выполнить запрос: ${e instanceof Error ? e.message : String(e)}</p>`,
                                buttons: [{ label: 'Ок', icon: 'ico_done', action: null }],
                            });
                        }
                    },
                },
                { label: 'Отмена', icon: 'ico_cancel', action: null },
            ],
        });
    });

    renderSelectedList();
};

export const initCart = ({
    injectItemIconStyles,
    injectSelectedItemsStyles,
    injectCartStyles,
    makeItemIconLink,
    fetchText,
    getUidFromCheckUser,
}: InitCartDeps): void => {
    injectItemIconStyles();
    injectSelectedItemsStyles();
    injectCartStyles();
    injectReloadBtnStyles();

    const cartObserver = new MutationObserver((mutations, obs) => {
        void mutations;
        const layout = pageDocument.querySelector('.cart_layout');
        if (!layout) return;

        obs.disconnect();

        const cartItems = parseCartItems(layout);
        cartItems.sort((a, b) => b.date.getTime() - a.date.getTime());
        const characters = parseCartCharacters(layout);
        const container = pageDocument.getElementById('mr_block_cart');
        if (!container) return;

        buildCartUI(cartItems, characters, container, layout, {
            makeItemIconLink,
            renderSelectedItems,
            appendReloadBtn,
            fetchText,
            getUidFromCheckUser,
        });
    });

    const startCartObserver = () => {
        cartObserver.observe(pageDocument.body, { childList: true, subtree: true });
    };
    if (pageDocument.body) startCartObserver();
    else pageDocument.addEventListener('DOMContentLoaded', startCartObserver);
};
