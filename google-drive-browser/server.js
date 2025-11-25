const http = require('http');
const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const url = require('url');

require('dotenv').config();

const port = 3000;

let drive;

async function initializeDrive() {
    const serviceAccount = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT);
    const auth = new google.auth.JWT(
        serviceAccount.client_email,
        null,
        serviceAccount.private_key,
        ['https://www.googleapis.com/auth/drive.readonly']
    );
    drive = google.drive({ version: 'v3', auth });
    console.log('✅ Drive API initialized');
}

const server = http.createServer(async (req, res) => {
    console.log('REQUEST:', req.url);
    
    // CORS headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }

    const parsedUrl = url.parse(req.url, true);
    const pathname = parsedUrl.pathname;

    // API endpoint to get files
    if (pathname === '/api/files' || pathname.startsWith('/api/files')) {
        await handleFilesAPI(req, res, parsedUrl.query);
        return;
    }

    // API endpoint to download files
    if (pathname === '/api/download') {
        await handleDownloadAPI(req, res, parsedUrl.query);
        return;
    }

    // Serve static files
    serveStaticFile(req, res);
});

// Handle files listing
async function handleFilesAPI(req, res, query) {
    try {
        const folderId = query.folderId;
        
        let queryString = "trashed = false";
        
        // If specific folder ID provided, use it
        if (folderId && folderId !== 'root') {
            queryString = `'${folderId}' in parents and trashed = false`;
        }
        // If no folder ID or root, show ALL accessible files
        else {
            queryString = "trashed = false";
        }

        console.log('🔍 Query:', queryString);

        const response = await drive.files.list({
            q: queryString,
            fields: 'files(id, name, mimeType, size, modifiedTime, webContentLink)',
            orderBy: 'name',
            pageSize: 100
        });

        console.log('✅ Found files:', response.data.files.length);

        const files = response.data.files.map(file => ({
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            isFolder: file.mimeType === 'application/vnd.google-apps.folder',
            size: file.size ? formatFileSize(file.size) : null,
            modified: file.modifiedTime ? new Date(file.modifiedTime).toLocaleString() : null,
            downloadUrl: file.webContentLink
        }));

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            success: true,
            files: files,
            count: files.length,
            query: queryString
        }));

    } catch (error) {
        console.error('❌ API Error:', error);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            success: false,
            error: error.message
        }));
    }
}

// Handle file download - NEW FUNCTION
async function handleDownloadAPI(req, res, query) {
    try {
        const fileId = query.fileId;
        const fileName = query.fileName || 'download';

        if (!fileId) {
            throw new Error('File ID is required');
        }

        console.log(`📥 Downloading file: ${fileId}`);

        // Get file metadata first
        const fileMetadata = await drive.files.get({
            fileId: fileId,
            fields: 'name, mimeType, size'
        });

        console.log('File info:', fileMetadata.data);

        const safeFileName = fileMetadata.data.name.replace(/[^a-zA-Z0-9.-]/g, '_');
        
        // Set download headers
        res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Access-Control-Allow-Origin', '*');

        console.log('Starting file stream...');

        // Stream the file directly from Google Drive
        const driveResponse = await drive.files.get(
            { fileId: fileId, alt: 'media' },
            { responseType: 'stream' }
        );

        // Pipe the file stream to the response
        driveResponse.data.pipe(res);

        driveResponse.data.on('end', () => {
            console.log(`✅ Download completed: ${safeFileName}`);
        });

        driveResponse.data.on('error', (error) => {
            console.error('❌ Stream error:', error);
            if (!res.headersSent) {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({
                    success: false,
                    error: 'Download stream failed'
                }));
            }
        });

    } catch (error) {
        console.error('❌ Download API Error:', error);
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            success: false,
            error: error.message,
            details: 'Check server logs for more information'
        }));
    }
}

// Serve static files
function serveStaticFile(req, res) {
    let filePath = req.url === '/' ? '/index.html' : req.url;
    filePath = path.join(__dirname, 'public', filePath);

    const extname = path.extname(filePath);
    const contentType = {
        '.html': 'text/html',
        '.js': 'text/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.gif': 'image/gif',
        '.ico': 'image/x-icon'
    }[extname] || 'text/plain';

    fs.readFile(filePath, (err, data) => {
        if (err) {
            if (err.code === 'ENOENT') {
                // Serve index.html for SPA routing
                fs.readFile(path.join(__dirname, 'public', 'index.html'), (err, data) => {
                    if (err) {
                        res.writeHead(404, { 'Content-Type': 'text/plain' });
                        res.end('File not found');
                    } else {
                        res.writeHead(200, { 'Content-Type': 'text/html' });
                        res.end(data);
                    }
                });
            } else {
                res.writeHead(500);
                res.end('Server error: ' + err.message);
            }
        } else {
            res.writeHead(200, { 'Content-Type': contentType });
            res.end(data);
        }
    });
}

// Helper function to format file size
function formatFileSize(bytes) {
    if (!bytes) return '0 B';
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return Math.round(bytes / Math.pow(1024, i) * 100) / 100 + ' ' + sizes[i];
}

async function startServer() {
    await initializeDrive();
    server.listen(port, () => {
        console.log('🚀 Server running on http://localhost:' + port);
        console.log('📡 Files API: http://localhost:' + port + '/api/files');
        console.log('📥 Download API: http://localhost:' + port + '/api/download');
        console.log('💡 Now showing ALL accessible files');
    });
}

startServer();