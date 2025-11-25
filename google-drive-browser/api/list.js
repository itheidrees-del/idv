import { google } from "googleapis";

export default async function handler(req, res) {
  try {
    // Get the service account key from environment variable
    const serviceAccount = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT);
    
    // Set up authentication
    const auth = new google.auth.JWT(
      serviceAccount.client_email,
      null,
      serviceAccount.private_key,
      ['https://www.googleapis.com/auth/drive.readonly']
    );

    // Create Drive client
    const drive = google.drive({ version: 'v3', auth });

    // Get folder ID from request or use 'root'
    const folderId = req.query.folderId || 'root';

    // List files in the folder
    const response = await drive.files.list({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'files(id, name, mimeType, webViewLink, webContentLink)',
      orderBy: 'name',
    });

    // Send the files back
    res.status(200).json({
      success: true,
      files: response.data.files
    });

  } catch (error) {
    console.error('Error:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
}