import { Menu, shell } from "electron";
export const initMenu = (
  openLogsFolder: () => Promise<void>,
) => {
  const menu = Menu.buildFromTemplate([
    { role: "appMenu" },
    { role: "fileMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        {
          label: "Open Logs Folder",
          click: openLogsFolder,
        },
        {
          label: "VIA Open Source Project",
          click: async () => {
            await shell.openExternal("https://github.com/the-via/app");
          },
        },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
};
