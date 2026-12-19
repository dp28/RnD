// Run once from Extensions > Apps Script in the existing shopping spreadsheet.
// Creates two restricted files in your Drive. Does not edit the shopping file.
function setupRnD() {
  const shopping = SpreadsheetApp.getActiveSpreadsheet();
  if (!shopping || !["Lists", "Categories", "Items", "History", "Changes"]
      .every(name => shopping.getSheetByName(name))) {
    throw new Error("Run this from the RnD shopping spreadsheet.");
  }
  const ui = SpreadsheetApp.getUi();
  const account = ui.prompt("RnD setup",
    "Enter the service account email from the shopping file’s Share panel. It will get Editor access to Config and People & gifts.",
    ui.ButtonSet.OK_CANCEL);
  if (account.getSelectedButton() !== ui.Button.OK) return;
  const email = account.getResponseText().trim().toLowerCase();
  if (!/^[\w.-]+@[\w.-]+\.gserviceaccount\.com$/.test(email) ||
      !shopping.getEditors().some(user => user.getEmail().toLowerCase() === email)) {
    throw new Error("The service account must already be an editor of this shopping file.");
  }
  const props = PropertiesService.getUserProperties();
  function getOrCreate(key, title) {
    const id = props.getProperty(key);
    if (id) return SpreadsheetApp.openById(id);
    const file = SpreadsheetApp.create(title);
    props.setProperty(key, file.getId());
    return file;
  }
  const config = getOrCreate("rndConfig", "RnD Config");
  const people = getOrCreate("rndPeople", "RnD People & gifts");
  const tab = config.getSheets()[0];
  if (!tab.getLastRow()) {
    tab.setName("Config");
    tab.getRange("A1:B3").setValues([
      ["feature", "spreadsheet"],
      ["shopping", shopping.getUrl()],
      ["people", people.getUrl()]
    ]);
    tab.setFrozenRows(1);
    tab.getRange("A1:B1").setBackground("#245b48").setFontColor("#ffffff").setFontWeight("bold");
    tab.setColumnWidth(1, 220);
    tab.setColumnWidth(2, 650);
    SpreadsheetApp.flush();
  }
  config.addEditor(email);
  people.addEditor(email);
  ui.alert("Copy this value to GitHub as CONFIG_SHEET_ID", config.getId(), ui.ButtonSet.OK);
}
