import type { MetadataRoute } from "next";

// Lets phones add PeopleNexa to the home screen with its own name and icon.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "PeopleNexa",
    short_name: "PeopleNexa",
    description: "Attendance, timesheets, payroll, leave and assets",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f7f9",
    theme_color: "#d4501a",
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}
