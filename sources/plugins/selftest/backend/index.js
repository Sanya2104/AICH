// sources/plugins/selftest/backend/index.js
// Backend плагина «Самопроверка AICH».
// Регистрирует IPC-хендлер "selftest": запускает runSelftest() и возвращает
// как структурированный отчёт, так и текстовое представление (formatSelftest).
// Ядро больше не владеет действием selftest — оно перенесено сюда.

export default {
  id: "selftest",
  handlers: {
    "selftest": async (payload) => {
      const { runSelftest, formatSelftest } = await import(
        "../../../server/selftest.js"
      );
      const only = payload && payload.only ? String(payload.only) : null;
      const report = await runSelftest({ only });
      return {
        ok: report.ok,
        passed: report.passed,
        failed: report.failed,
        skipped: report.skipped,
        failures: report.failures || [],
        groups: report.groups || [],
        text: formatSelftest(report),
      };
    },
  },
};