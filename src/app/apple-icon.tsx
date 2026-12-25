import { ImageResponse } from "next/og";

// Home-screen icon for iPhones: the PeopleNexa mark on the brand orange.
export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#d4501a",
          color: "#ffffff",
          fontSize: 76,
          fontWeight: 700,
          letterSpacing: -2,
        }}
      >
        PN
      </div>
    ),
    size,
  );
}
