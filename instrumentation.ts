export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.FRIGOLO_WEEKLY_MENUS === "1") {
    const { startWeeklyMenus } = await import("./lib/weekly-menus");
    startWeeklyMenus();
  }
}
