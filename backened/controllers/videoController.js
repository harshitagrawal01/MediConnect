import pkg from 'agora-token';
const { RtcTokenBuilder, RtcRole } = pkg;
import jwt from 'jsonwebtoken';
import appointmentModel from '../models/appointmentModel.js'

const generateToken = async (req, res) => {
  try {
    const authToken = req.headers.token || req.headers.dtoken;
    if (!authToken) {
      return res.status(401).json({ success: false, message: 'Not Authorized, Login Again' });
    }

    let callerId;
    try {
      const decoded = jwt.verify(authToken, process.env.JWT_SECRET);
      callerId = String(decoded.id);
    } catch {
      return res.status(401).json({ success: false, message: 'Invalid or expired token' });
    }

    const { appointmentId, uid } = req.body;
    const appointment = await appointmentModel.findById(appointmentId);
    if (!appointment) return res.status(404).json({ success: false, message: 'Appointment not found' })

    const isParticipant =
      callerId === String(appointment.userId) ||
      callerId === String(appointment.docId);
    if (!isParticipant) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: you are not a participant of this appointment',
      });
    }

    if (!appointment.payment) return res.json({ success: false, message: 'Payment not completed' })
    if (appointment.cancelled) return res.json({ success: false, message: 'Appointment cancelled' })
    if (appointment.isCompleted) return res.json({ success: false, message: 'Appointment already completed' })

    const appId = process.env.AGORA_APP_ID
    const appCertificate = process.env.AGORA_APP_CERTIFICATE
    const channelName = appointmentId
    const privilegeExpireTime = Math.floor(Date.now() / 1000) + 3600

    const numericUid = parseInt(uid) || 0

    const token = RtcTokenBuilder.buildTokenWithUid(
      appId,
      appCertificate,
      channelName,
      numericUid,
      RtcRole.PUBLISHER,
      privilegeExpireTime
    )

    return res.json({ success: true, token });

  } catch (error) {
    console.log(error)
    res.json({ success: false, message: error.message })
  }
}

export { generateToken }