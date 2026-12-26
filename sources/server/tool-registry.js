// Реестр инструментов агента AICH. Контракт инструмента:
//   { name, schema?, run?, validate? }
//   - name     — имя действия (оно же action в JSON-протоколе модели);
//   - schema   — OpenAI-совместимая function-схема (нативный tool-calling);
//   - run(root, toolAction, ctx) — исполнитель; ctx = { appRoot, signal,
//     history, readFragments }. Отсутствует у псевдо-инструментов
//     (plan/done), которые обрабатывает фронтенд до agentExecute;
//   - validate(action) — опциональная проверка формы действия самим
//     инструментом (вызывается из validateActionShape; ядро про
//     конкретные инструменты не знает).
//
// Регистрация: встроенные инструменты — в agent-tools.js и модулях
// инструментов (agent-tools-smart.js и т.п.) при загрузке ES-модуля.
// Новый инструмент = одна запись registerTool({...}) в своём модуле;
// switch-диспетчер agentExecute при этом НЕ правится.

const registry = new Map(); // name -> { name, schema, run, validate }

export function registerTool(def) {
  if (!def || typeof def.name !== "string" || !def.name.trim()) {
    throw new Error("registerTool: требуется поле name");
  }
  const name = def.name.trim();
  if (registry.has(name)) {
    throw new Error(`registerTool: инструмент "${name}" уже зарегистрирован`);
  }
  registry.set(name, {
    name,
    schema: def.schema || null,
    run: typeof def.run === "function" ? def.run : null,
    validate: typeof def.validate === "function" ? def.validate : null,
  });
}

export function hasTool(name) {
  return registry.has(String(name));
}

export function toolNames() {
  return [...registry.keys()];
}

// Схемы для секции tools запроса (нативный tool-calling). Порядок = порядок регистрации.
export function getToolSchemas() {
  return [...registry.values()]
    .filter((t) => t.schema)
    .map((t) => t.schema);
}

// Валидация формы действия валидатором самого инструмента.
// true — валидатор применён; false — действия в реестре нет (ядро прогонит
// свои общие правила). Бросает Error при невалидной форме.
export function validateToolAction(action) {
  const tool = action && registry.get(action.action);
  if (!tool || !tool.validate) return false;
  tool.validate(action);
  return true;
}

// Диспетчер: выполняет действие по имени из реестра.
export async function dispatchAgentAction(root, toolAction, ctx = {}) {
  const action = toolAction && toolAction.action;
  const tool = registry.get(action);
  if (!tool) {
    throw new Error(
      "Неизвестное действие: " +
        action +
        ". Используй одну из форм: " +
        toolNames().join(", ") +
        ".",
    );
  }
  if (!tool.run) {
    // plan/done и прочие псевдо-инструменты обрабатывает фронтенд.
    throw new Error(
      `Действие "${action}" не выполняется на сервере (обрабатывается интерфейсом).`,
    );
  }
  return await tool.run(root, toolAction, ctx);
}

// ═══ Хелперы построения схем (общие для всех регистрирующих модулей) ═══

export function _toolSchema(name, description, properties, required = []) {
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: {
        type: "object",
        properties,
        required,
      },
    },
  };
}

export const _strProp = (description) => ({
  type: "string",
  description,
});