const axios = require("axios");
const FormData = require("form-data");
const fs = require("fs");
require("dotenv").config();
const omni = require("./omni.service");

// Every message goes through Omni Suite while OMNIO_API_KEY is set (WA_PROVIDER=flaxxa puts the old route back). If Omni
// refuses one - a template it does not have, an empty wallet, an outage - and FLAXXA_TOKEN is still set, that message
// goes by Flaxxa instead. Returns null when the caller should use Flaxxa.
async function viaOmni(label, send) {
  if (!omni.omniOn()) return null;
  try {
    return await send();
  } catch (e) {
    if (!process.env.FLAXXA_TOKEN) throw e;
    console.warn(`[whatsapp] Omni failed for ${label}, sending by Flaxxa instead: ${String((e && e.message) || e).slice(0, 200)}`);
    return null;
  }
}
const omniTpl = (label, phone, name, variables, headerMedia) =>
  viaOmni(label, () => omni.omniSendTemplate({ phone: omni.toWaNumber(phone), name, variables: variables.map(String), headerMedia }));

const PENDING_HEADER_URL = process.env.PENDING_HEADER_IMAGE_URL || "https://storage.googleapis.com/subhojanam/Avail%2080G%20Exemption%20(1).jpg";
let pendingHeader = null;

const sendPendingWhatsapp = async (phone, donorName, amount) => {
  const o = await viaOmni("pending reminder", async () => {
    // Meta could not pull the header picture straight from the storage link ("Media upload error"), so it goes up to
    // Omni once and is reused.
    if (!pendingHeader) {
      const res = await fetch(PENDING_HEADER_URL, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error(`header picture HTTP ${res.status}`);
      pendingHeader = await omni.omniUpload(Buffer.from(await res.arrayBuffer()), "header.jpg", "image/jpeg");
    }
    return omni.omniSendTemplate({
      phone: omni.toWaNumber(phone),
      name: "subhojanam_seva_pending",
      variables: [donorName, amount, "Annadana Seva", "Once completed, the amount will be allocated towards providing meals"].map(String),
      headerMedia: pendingHeader,
    });
  });
  if (o) return o;
  const response = await axios.post(
    "https://wapi.flaxxa.com/api/v1/sendtemplatemessage",
    {
      token: process.env.FLAXXA_TOKEN,
      phone: phone,
      template_name: "subhojanam_seva_pending",
      template_language: "en",
      components: [
        {
          type: "header",
          parameters: [
            {
              type: "image",
              image: {
                link: "https://storage.googleapis.com/subhojanam/Avail%2080G%20Exemption%20(1).jpg",
              },
            },
          ],
        },
        {
          type: "body",
          parameters: [
            { type: "text", text: String(donorName) },
            { type: "text", text: String(amount) },
            { type: "text", text: "Annadana Seva" },
            {
              type: "text",
              text: "Once completed, the amount will be allocated towards providing meals",
            },
          ],
        },
      ],
    },
    { headers: { "Content-Type": "application/json" } },
  );

  return response.data;
};

// const sendReceiptWhatsapp = async (phone, filePath, donorName, amount, paymentType = "normal") => {

//   const form = new FormData();

//   form.append("token", process.env.FLAXXA_TOKEN);
//   form.append("phone", phone);

//   let templateName = "annadana_acknowledgement_receipt";
//   if (paymentType === "subscription") {
//     templateName = "andseva_monthly_success_reciept";
//   }
//   form.append("template_name", templateName);
//   form.append("template_language", "en");

//   form.append(
//     "components",
//     JSON.stringify([
//       {
//         type: "body",
//         parameters: [
//           {
//             type: "text",
//             text: donorName
//           },
//           {
//             type: "text",
//             text: String(amount)
//           }
//         ]
//       }
//     ])
//   );

//   form.append(
//     "header_attachment",
//     fs.createReadStream(filePath),
//       {
//         filename: "Donation_Acknowledgment_Receipt.pdf",
//         contentType: "application/pdf"
//       }
//   );

//   const response = await axios.post(
//     "https://wapi.flaxxa.com/api/v1/sendtemplatemessage_withattachment",
//     form,
//     {
//       headers: form.getHeaders()
//     }
//   );

//   return response.data;
// };

const sendReceiptWhatsapp = async (
  phone,
  filePath,
  donorName,
  amount,
  paymentType = "normal",
) => {
  if (omni.omniOn()) {
    const monthly = paymentType === "subscription";
    // The monthly template has two fill-ins (name, amount); the one-off receipt has three.
    const o = await viaOmni("receipt", async () => {
      const media = await omni.omniUpload(fs.readFileSync(filePath), "Donation_Acknowledgment_Receipt.pdf", "application/pdf");
      media.filename = "Donation_Acknowledgment_Receipt.pdf";
      return omni.omniSendTemplate({
        phone: omni.toWaNumber(phone),
        name: monthly ? "andseva_monthly_success_reciept" : "common_donation_success_reciept",
        variables: monthly ? [donorName, String(amount)] : [donorName, String(amount), "Annadana Seva"],
        headerMedia: media,
      });
    });
    if (o) return o;
  }
  const form = new FormData();

  form.append("token", process.env.FLAXXA_TOKEN);
  form.append("phone", phone);

  let templateName = "common_donation_success_reciept"; // Updated template name
  if (paymentType === "subscription") {
    templateName = "andseva_monthly_success_reciept";
  }
  form.append("template_name", templateName);
  form.append("template_language", "en");

  form.append(
    "components",
    JSON.stringify([
      {
        type: "body",
        parameters: [
          {
            type: "text",
            text: donorName, // 1st parameter: Name
          },
          {
            type: "text",
            text: String(amount), // 2nd parameter: Amount
          },
          {
            type: "text",
            text: "Annadana Seva", // 3rd parameter: Hardcoded service name
          },
        ],
      },
    ]),
  );

  form.append("header_attachment", fs.createReadStream(filePath), {
    filename: "Donation_Acknowledgment_Receipt.pdf",
    contentType: "application/pdf",
  });

  const response = await axios.post(
    "https://wapi.flaxxa.com/api/v1/sendtemplatemessage_withattachment",
    form,
    {
      headers: form.getHeaders(),
    },
  );

  return response.data;
};


const sendPrasadamDispatchWhatsapp = async (phone, donorName, trackingNumber = "") => {
  const o = await omniTpl("prasadam dispatch", phone, "prasadam_dispatch_notification", [donorName, trackingNumber || "Will be shared shortly"]);
  if (o) return o;
  const response = await axios.post(
    "https://wapi.flaxxa.com/api/v1/sendtemplatemessage",
    {
      apikey: process.env.FLAXXA_API_KEY,
      to: phone,
      template_name: "prasadam_dispatch_notification",
      template_language: "en",
      components: [
        {
          type: "body",
          parameters: [
            { type: "text", text: donorName },
            { type: "text", text: trackingNumber || "Will be shared shortly" },
          ],
        },
      ],
    },
    { headers: { "Content-Type": "application/json" } }
  );
  return response.data;
};

const sendBirthdayWishWhatsapp = async (phone, donorName) => {
  const o = await omniTpl("birthday wish", phone, "birthday_wish_donation_ask", [donorName]);
  if (o) return o;
  const response = await axios.post(
    "https://wapi.flaxxa.com/api/v1/sendtemplatemessage",
    {
      token: process.env.FLAXXA_TOKEN,
      phone: phone,
      template_name: "birthday_wish_donation_ask",
      template_language: "en",
      components: [
        {
          type: "body",
          parameters: [{ type: "text", text: String(donorName) }],
        },
      ],
    },
    { headers: { "Content-Type": "application/json" } },
  );
  return response.data;
};

const sendAnniversaryWishWhatsapp = async (phone, donorName) => {
  const o = await omniTpl("anniversary wish", phone, "anniversary_wish_donation_ask", [donorName]);
  if (o) return o;
  const response = await axios.post(
    "https://wapi.flaxxa.com/api/v1/sendtemplatemessage",
    {
      token: process.env.FLAXXA_TOKEN,
      phone: phone,
      template_name: "anniversary_wish_donation_ask",
      template_language: "en",
      components: [
        {
          type: "body",
          parameters: [{ type: "text", text: String(donorName) }],
        },
      ],
    },
    { headers: { "Content-Type": "application/json" } },
  );
  return response.data;
};

// Birthday wish sent directly to the honoree (sevak) — {{1}} = sevakName
const sendBirthdayWishToSevak = async (phone, sevakName) => {
  const o = await omniTpl("birthday wish (sevak)", phone, "birthday_wish_to_sevak", [sevakName]);
  if (o) return o;
  const response = await axios.post(
    "https://wapi.flaxxa.com/api/v1/sendtemplatemessage",
    {
      token: process.env.FLAXXA_TOKEN,
      phone,
      template_name: "birthday_wish_to_sevak",
      template_language: "en",
      components: [{ type: "body", parameters: [{ type: "text", text: String(sevakName) }] }],
    },
    { headers: { "Content-Type": "application/json" } }
  );
  return response.data;
};

// Birthday wish sent to donor mentioning sevak name — {{1}} = donorName, {{2}} = sevakName
const sendBirthdayWishToDonor = async (phone, donorName, sevakName) => {
  const o = await omniTpl("birthday wish (donor)", phone, "birthday_wish_to_donor", [donorName, sevakName]);
  if (o) return o;
  const response = await axios.post(
    "https://wapi.flaxxa.com/api/v1/sendtemplatemessage",
    {
      token: process.env.FLAXXA_TOKEN,
      phone,
      template_name: "birthday_wish_to_donor",
      template_language: "en",
      components: [{
        type: "body",
        parameters: [
          { type: "text", text: String(donorName) },
          { type: "text", text: String(sevakName) },
        ],
      }],
    },
    { headers: { "Content-Type": "application/json" } }
  );
  return response.data;
};

// Anniversary wish sent directly to the honoree (sevak) — {{1}} = sevakName
const sendAnniversaryWishToSevak = async (phone, sevakName) => {
  const o = await omniTpl("anniversary wish (sevak)", phone, "anniversary_wish_to_sevak", [sevakName]);
  if (o) return o;
  const response = await axios.post(
    "https://wapi.flaxxa.com/api/v1/sendtemplatemessage",
    {
      token: process.env.FLAXXA_TOKEN,
      phone,
      template_name: "anniversary_wish_to_sevak",
      template_language: "en",
      components: [{ type: "body", parameters: [{ type: "text", text: String(sevakName) }] }],
    },
    { headers: { "Content-Type": "application/json" } }
  );
  return response.data;
};

// Anniversary wish sent to donor mentioning sevak name — {{1}} = donorName, {{2}} = sevakName
const sendAnniversaryWishToDonor = async (phone, donorName, sevakName) => {
  const o = await omniTpl("anniversary wish (donor)", phone, "anniversary_wish_to_donor", [donorName, sevakName]);
  if (o) return o;
  const response = await axios.post(
    "https://wapi.flaxxa.com/api/v1/sendtemplatemessage",
    {
      token: process.env.FLAXXA_TOKEN,
      phone,
      template_name: "anniversary_wish_to_donor",
      template_language: "en",
      components: [{
        type: "body",
        parameters: [
          { type: "text", text: String(donorName) },
          { type: "text", text: String(sevakName) },
        ],
      }],
    },
    { headers: { "Content-Type": "application/json" } }
  );
  return response.data;
};

module.exports = {
  sendReceiptWhatsapp,
  sendPendingWhatsapp,
  sendPrasadamDispatchWhatsapp,
  sendBirthdayWishWhatsapp,
  sendAnniversaryWishWhatsapp,
  sendBirthdayWishToSevak,
  sendBirthdayWishToDonor,
  sendAnniversaryWishToSevak,
  sendAnniversaryWishToDonor,
  sendUtilityMessage,
};

// Common utility template — same pattern as the main hkmsite2.0-server.
// One approved Meta template (hkm_utility_notification, Utility category,
// body: {{1}}) reused for any one-off transactional message across all
// platforms. Template name configurable via env so it can be renamed if
// Meta requires it; set WAPI_UTILITY_TEMPLATE_NAME once after approval.
const UTILITY_TEMPLATE_NAME = process.env.WAPI_UTILITY_TEMPLATE_NAME || "hkm_utility_notification";

async function sendUtilityMessage(phone, messageText) {
  const o = await omniTpl("utility message", phone, UTILITY_TEMPLATE_NAME, [messageText]);
  if (o) return o;
  const response = await axios.post(
    "https://wapi.flaxxa.com/api/v1/sendtemplatemessage",
    {
      token: process.env.FLAXXA_TOKEN,
      phone: String(phone).replace(/\D/g, ""),
      template_name: UTILITY_TEMPLATE_NAME,
      template_language: "en",
      components: [{ type: "body", parameters: [{ type: "text", text: String(messageText) }] }],
    },
    { headers: { "Content-Type": "application/json" } }
  );
  return response.data;
}
