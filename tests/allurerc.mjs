const modeEnv = (mode) => ({
  matcher: ({ labels }) => labels.some((l) => l.name === "storage_mode" && l.value === mode),
});

export default {
  name: "VPN-панель: автотесты",
  output: "./allure-report",
  historyPath: "./allure-history.jsonl",
  environments: {
    json: modeEnv("json"),
    mysql: modeEnv("mysql"),
  },
  plugins: {
    awesome: {
      options: {
        reportName: "VPN-панель: автотесты",
        reportLanguage: "ru",
        groupBy: ["epic", "feature", "story"],
      },
    },
  },
};
