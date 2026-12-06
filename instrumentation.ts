export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.FRIGOLO_WEEKLY_MENUS === "1") {
    const { startWeeklyMenus } = await import("./lib/weekly-menus");
    startWeeklyMenus();
  }
  if (process.env.FRIGOLO_RECIPE_IMAGES === "1") {
    const { startRecipeImages } = await import("./lib/recipe-images");
    startRecipeImages();
  }
}
